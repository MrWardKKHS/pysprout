// Runs one student program at a time inside a Pyodide interpreter. Shared by the
// browser worker (worker.mjs) and the Node checks (scripts/check_solutions.mjs).
//
// Everything here runs next to untrusted code, so nothing here decides whether
// an answer is correct and no expected output ever reaches this file. The
// caller owns the clock and the comparison.

const MIB = 1024 * 1024;

// Emscripten over-requests when it grows the heap: its smallest attempt is 5%
// above the current size. Without this slack, a program well inside its limit
// would be refused as the heap neared the cap.
const GROWTH_SLACK = 1.05;

const HARNESS = String.raw`
import ast, bisect, builtins, collections, functools, gc, heapq, io, itertools, json, math, string, sys, traceback, types

OUTPUT_LIMIT = 64 * 1024
SAFE_NAMES = (
    'abs', 'all', 'any', 'bool', 'chr', 'dict', 'enumerate', 'float', 'input', 'int', 'len',
    'list', 'map', 'max', 'min', 'ord', 'print', 'range', 'reversed', 'round', 'set', 'sorted',
    'str', 'sum', 'tuple', 'zip', 'Exception', 'ValueError', 'TypeError', 'ArithmeticError',
    '__build_class__',
)


def _namespace(module, names=None):
    if names is None:
        names = [name for name in dir(module) if not name.startswith('_')]
    return types.SimpleNamespace(
        **{name: getattr(module, name) for name in names if hasattr(module, name)}
    )


SAFE_MODULES = {
    'math': _namespace(math),
    'collections': _namespace(
        collections, ('Counter', 'OrderedDict', 'defaultdict', 'deque')
    ),
    'string': _namespace(
        string,
        (
            'ascii_letters', 'ascii_lowercase', 'ascii_uppercase',
            'digits', 'hexdigits', 'octdigits', 'punctuation', 'whitespace',
        ),
    ),
    'itertools': _namespace(
        itertools,
        (
            'accumulate', 'batched', 'chain', 'combinations',
            'combinations_with_replacement', 'compress', 'count', 'cycle',
            'dropwhile', 'filterfalse', 'groupby', 'islice', 'pairwise',
            'permutations', 'product', 'repeat', 'starmap', 'takewhile', 'zip_longest',
        ),
    ),
    'bisect': _namespace(
        bisect, ('bisect', 'bisect_left', 'bisect_right', 'insort', 'insort_left', 'insort_right')
    ),
    'heapq': _namespace(
        heapq,
        ('heapify', 'heappop', 'heappush', 'heappushpop', 'heapreplace', 'merge', 'nlargest', 'nsmallest'),
    ),
    'functools': _namespace(
        functools, ('cache', 'cmp_to_key', 'lru_cache', 'partial', 'reduce')
    ),
}
# Non-dunder routes from an ordinary object to a frame, and from there to this harness.
BLOCKED_ATTRIBUTES = {
    'gi_frame', 'gi_code', 'gi_yieldfrom', 'cr_frame', 'cr_code', 'cr_await', 'cr_origin',
    'ag_frame', 'ag_code', 'ag_await', 'f_back', 'f_builtins', 'f_code', 'f_globals',
    'f_locals', 'tb_frame', 'tb_next',
}
BLOCKED_EVENTS = (
    'open', 'os.', 'socket.', 'subprocess.', 'ctypes.', 'winreg.', 'shutil.', 'pathlib.',
    'tempfile.', 'urllib.', 'http.', 'webbrowser.', 'import', 'sys._getframe', 'gc.',
    'code.__new__', 'function.__new__', 'marshal.', 'pickle.',
)
student_is_running = False


def audit(event, _args):
    if student_is_running and event.startswith(BLOCKED_EVENTS):
        raise PermissionError(f'Operation blocked by PySprout: {event}')


sys.addaudithook(audit)


class OutputLimit(BaseException):
    pass


class BlockedCode(Exception):
    def __init__(self, line, text):
        super().__init__(text)
        self.line = line


class Capture(io.TextIOBase):
    def __init__(self):
        self.parts = []
        self.size = 0
        self.exceeded = False

    def writable(self):
        return True

    def write(self, text):
        self.size += len(text.encode('utf-8'))
        if self.size > OUTPUT_LIMIT:
            self.exceeded = True
            raise OutputLimit()
        self.parts.append(text)
        return len(text)


def is_blocked_attribute(name):
    return name.startswith('__') or name in BLOCKED_ATTRIBUTES


def reject_blocked_code(tree):
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Attribute):
            names = [node.attr]
        elif isinstance(node, ast.MatchClass):
            names = node.kwd_attrs
        for name in names:
            if is_blocked_attribute(name):
                raise BlockedCode(node.lineno, f'.{name} is not available in PySprout.')


def describe(error):
    line = None
    frame = error.__traceback__
    while frame is not None:
        if frame.tb_frame.f_code.co_filename == 'main.py':
            line = frame.tb_lineno
        frame = frame.tb_next
    if isinstance(error, BlockedCode):
        line = error.line
    elif isinstance(error, SyntaxError):
        line = error.lineno
    try:
        details = traceback.TracebackException.from_exception(error, lookup_lines=False)
        lines = ''.join(details.format_exception_only()).strip().splitlines()
        text = lines[-1].strip()
    except Exception:
        text = type(error).__name__
    if isinstance(error, BlockedCode):
        text = str(error)
    kind = type(error).__name__ if type(error).__module__ == 'builtins' else 'Exception'
    return {'kind': kind, 'line': line, 'text': text}


def run_case(code, stdin, allowed_imports_json='[]'):
    global student_is_running
    stdout = Capture()
    verdict = 'finished'
    error = None
    allowed = {name: getattr(builtins, name) for name in SAFE_NAMES}
    allowed_imports = json.loads(allowed_imports_json) if allowed_imports_json else []
    if allowed_imports:
        allowed_modules = {
            name: SAFE_MODULES[name] for name in allowed_imports if name in SAFE_MODULES
        }

        def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
            if level != 0 or name not in allowed_modules:
                raise ImportError(f"Module '{name}' is not available in PySprout.")
            return allowed_modules[name]

        allowed['__import__'] = safe_import
    scope = {'__builtins__': allowed, '__name__': '__main__'}
    saved = sys.stdin, sys.stdout, sys.stderr
    sys.stdin, sys.stdout, sys.stderr = io.StringIO(stdin), stdout, Capture()
    try:
        tree = ast.parse(code, 'main.py')
        reject_blocked_code(tree)
        program = compile(tree, 'main.py', 'exec')
        student_is_running = True
        try:
            exec(program, scope, scope)
        finally:
            student_is_running = False
    except OutputLimit:
        pass
    except MemoryError:
        verdict = 'memory_limit'
    except BaseException as caught:
        verdict = 'runtime_error'
        error = describe(caught)
    finally:
        sys.stdin, sys.stdout, sys.stderr = saved
    if stdout.exceeded:
        verdict = 'output_limit'
    result = json.dumps({'verdict': verdict, 'stdout': ''.join(stdout.parts), 'error': error})
    scope.clear()
    del scope, stdout, allowed
    gc.collect()
    return result


# Load everything lazily imported by error reporting before the heap is measured.
run_case('print(missing)', '')
run_case('if', '')
`;

/**
 * @param {(options?: object) => Promise<any>} loadPyodide
 * @param {object} [options] Extra options for loadPyodide.
 */
export async function createSandbox(loadPyodide, options = {}) {
  let heapCap = Infinity;
  let growthDenied = false;

  // Python's allocator ends up here when it needs more heap. Refusing makes
  // malloc return NULL, so Python raises a real MemoryError, as it would under
  // an operating-system memory limit. This must be in place before the
  // interpreter creates its memory.
  const grow = WebAssembly.Memory.prototype.grow;
  WebAssembly.Memory.prototype.grow = function (pages) {
    if (this.buffer.byteLength + pages * 65536 > heapCap) {
      growthDenied = true;
      throw new RangeError('PySprout memory limit reached');
    }
    return grow.call(this, pages);
  };

  const pyodide = await loadPyodide({
    stdout: () => {},
    stderr: () => {},
    ...options,
  });
  pyodide.runPython(HARNESS);
  const runCase = pyodide.globals.get('run_case');
  const baseline = pyodide._module.HEAPU8.length;

  return {
    /**
     * @returns {{verdict: string, stdout: string, error: object | null, discard: boolean}}
     *   `discard` means the interpreter should not be used again.
     */
    run(code, stdin, memoryMb, allowedImports = []) {
      heapCap = Math.ceil((baseline + memoryMb * MIB) * GROWTH_SLACK);
      growthDenied = false;
      let result;
      let crashed = false;
      try {
        result = JSON.parse(
          runCase(code, stdin, JSON.stringify(allowedImports)),
        );
      } catch {
        crashed = true;
        result = {
          verdict: 'runtime_error',
          stdout: '',
          error: {
            kind: 'Exception',
            line: null,
            text: 'Python stopped unexpectedly while running this program.',
          },
        };
      }
      // Reported from here so that "except Exception:" cannot hide the limit.
      if (growthDenied) {
        result = { verdict: 'memory_limit', stdout: '', error: null };
      }
      // A heap never shrinks and freed space fragments, so a memory-hungry test
      // gets a fresh interpreter next. Otherwise a program's limit would depend
      // on which tests happened to run before it.
      const heapGrew =
        pyodide._module.HEAPU8.length > baseline + (memoryMb * MIB) / 4;
      return {
        ...result,
        discard: crashed || heapGrew || result.verdict === 'memory_limit',
      };
    },
  };
}
