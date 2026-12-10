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

// Only loaded by the Sandbox's worker. It records every line, function call and
// expression the program runs, so the page can step forwards and backwards
// through a finished recording. It uses the harness above, so a program has the
// same built-ins and imports as it would when judged.
const TRACER = String.raw`
TRACE_ITEMS = 40
TRACE_DEPTH = 3
TRACE_TEXT = 120
MODULE_NAMES = {id(namespace): name for name, namespace in SAFE_MODULES.items()}
QUIET_ERRORS = (StopIteration, GeneratorExit, StopAsyncIteration)
BEFORE = '__ps_before__'
AFTER = '__ps_after__'
LOOP = '__ps_loop__'
STORED = '__ps_stored__'
KEEP = '__ps_keep__'
# Expressions whose value is recorded with a fresh copy of the stack, because
# working them out can change variables.
CHANGES_STATE = ('Call', 'NamedExpr')
OPERATORS = {
    'Add': '+', 'Sub': '-', 'Mult': '*', 'Div': '/', 'FloorDiv': '//', 'Mod': '%',
    'Pow': '**', 'MatMult': '@', 'LShift': '<<', 'RShift': '>>', 'BitOr': '|',
    'BitXor': '^', 'BitAnd': '&',
}


class StepLimit(BaseException):
    pass


class TraceCapture(io.TextIOBase):
    def __init__(self):
        self.parts = []
        self.size = 0
        self.chars = 0
        self.exceeded = False

    def writable(self):
        return True

    def write(self, text):
        self.size += len(text.encode('utf-8'))
        if self.size > OUTPUT_LIMIT:
            self.exceeded = True
            raise OutputLimit()
        self.parts.append(text)
        self.chars += len(text)
        return len(text)


def short(text, limit=TRACE_TEXT):
    return text if len(text) <= limit else text[: limit - 1] + '…'


def snap(value, depth, seen):
    kind = type(value)
    name = kind.__name__
    if value is None or kind in (bool, int, float, complex):
        return {'t': name, 'r': short(repr(value), 60)}
    if kind is str:
        return {'t': 'str', 'r': short(repr(value)), 'n': len(value)}
    if isinstance(value, types.FunctionType):
        code = value.__code__
        params = code.co_varnames[: code.co_argcount + code.co_kwonlyargcount]
        return {
            't': 'function',
            'r': f"{value.__name__}({', '.join(params)})",
            'name': value.__name__,
            'line': code.co_firstlineno,
        }
    if isinstance(value, (types.BuiltinFunctionType, types.MethodType)):
        return {'t': 'function', 'r': f'{value.__name__}(…)', 'name': value.__name__, 'b': True}
    if isinstance(value, type):
        built_in = value.__module__ == 'builtins'
        return {'t': 'class', 'r': value.__name__, 'name': value.__name__, 'b': built_in}
    if id(value) in MODULE_NAMES:
        return {'t': 'module', 'r': MODULE_NAMES[id(value)]}
    if kind is range:
        return {'t': 'range', 'r': repr(value), 'n': len(value)}
    oid = id(value)
    is_map = isinstance(value, dict)
    is_seq = isinstance(value, (list, tuple, set, frozenset, collections.deque))
    if is_map or is_seq:
        result = {'t': name, 'id': oid, 'n': len(value)}
        if depth >= TRACE_DEPTH or oid in seen:
            result['cut'] = True
            return result
        seen = seen | {oid}
        if is_map:
            pairs = []
            for index, (key, item) in enumerate(value.items()):
                if index >= TRACE_ITEMS:
                    break
                pairs.append([snap(key, depth + 1, seen), snap(item, depth + 1, seen)])
            result['pairs'] = pairs
        else:
            items = list(itertools.islice(value, TRACE_ITEMS))
            if isinstance(value, (set, frozenset)):
                try:
                    items.sort()
                except Exception:
                    pass
            result['items'] = [snap(item, depth + 1, seen) for item in items]
        return result
    attributes = getattr(value, '__dict__', None)
    if isinstance(attributes, dict) and not isinstance(value, types.SimpleNamespace):
        result = {'t': name, 'id': oid, 'n': len(attributes), 'obj': True}
        if depth >= TRACE_DEPTH or oid in seen:
            result['cut'] = True
            return result
        seen = seen | {oid}
        result['pairs'] = [
            [{'t': 'attr', 'r': key}, snap(item, depth + 1, seen)]
            for key, item in list(attributes.items())[:TRACE_ITEMS]
            if not key.startswith('__')
        ]
        return result
    # The type's own repr, never one the program defined, which could run forever.
    return {'t': name, 'r': short(object.__repr__(value))}


def frame_variables(frame):
    found = []
    for name, value in list(frame.f_locals.items()):
        if name.startswith('__'):
            continue
        found.append([name, snap(value, 0, frozenset())])
    return found


# ---- Describing the program, so the page can explain each step ----


class SourceMap:
    def __init__(self, source):
        self.source = source
        self.lines = [line.encode('utf-8') for line in source.split('\n')]

    def column(self, line, byte_column):
        # The ast module counts UTF-8 bytes; the page counts characters.
        text = self.lines[line - 1] if 0 < line <= len(self.lines) else b''
        return len(text[:byte_column].decode('utf-8', 'replace'))

    def text(self, node, limit=60):
        if node is None:
            return ''
        segment = ast.get_source_segment(self.source, node) or ''
        return short(' '.join(segment.split()), limit)

    def where(self, node):
        return {
            'l': node.lineno,
            'c': self.column(node.lineno, node.col_offset),
            'el': node.end_lineno,
            'ec': self.column(node.end_lineno, node.end_col_offset),
        }


def describe_statements(tree, source_map):
    statements = []
    definitions = []
    text = source_map.text
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            decorators = getattr(node, 'decorator_list', [])
            first = min([node.lineno] + [item.lineno for item in decorators])
            parameters = []
            arguments = getattr(node, 'args', None)
            if arguments is not None:
                parameters = [
                    *arguments.posonlyargs, *arguments.args,
                    *([arguments.vararg] if arguments.vararg else []),
                    *arguments.kwonlyargs,
                    *([arguments.kwarg] if arguments.kwarg else []),
                ]
            definitions.append({
                's': first,
                'e': node.end_lineno,
                'name': getattr(node, 'name', 'lambda'),
                # Where each parameter's name is, so the page can show the value it was given.
                'params': [
                    {
                        'name': parameter.arg,
                        'l': parameter.lineno,
                        'c': source_map.column(parameter.lineno, parameter.col_offset),
                    }
                    for parameter in parameters
                ],
            })
        if not isinstance(node, ast.stmt):
            continue
        item = {'k': type(node).__name__, 'l': node.lineno, 'el': node.end_lineno}
        if isinstance(node, ast.Assign):
            item['targets'] = [text(target, 30) for target in node.targets]
            item['value'] = text(node.value)
            item['simple'] = isinstance(node.value, ast.Constant)
            item['unpack'] = isinstance(node.targets[0], (ast.Tuple, ast.List))
        elif isinstance(node, ast.AugAssign):
            item['target'] = text(node.target, 30)
            item['op'] = OPERATORS.get(type(node.op).__name__, '?')
            item['value'] = text(node.value)
        elif isinstance(node, ast.AnnAssign):
            item['targets'] = [text(node.target, 30)]
            item['value'] = text(node.value)
            item['simple'] = isinstance(node.value, ast.Constant)
        elif isinstance(node, ast.Expr):
            item['value'] = text(node.value)
            if isinstance(node.value, ast.Call):
                item['call'] = text(node.value.func, 30)
        elif isinstance(node, (ast.For, ast.AsyncFor)):
            item['target'] = text(node.target, 30)
            item['iter'] = text(node.iter)
        elif isinstance(node, (ast.While, ast.If, ast.Assert)):
            item['test'] = text(node.test)
            if isinstance(node, ast.If):
                line = source_map.source.split('\n')[node.lineno - 1].lstrip()
                item['elif'] = line.startswith('elif')
                item['else'] = False
                if node.orelse:
                    first = node.orelse[0]
                    next_line = source_map.source.split('\n')[first.lineno - 1].lstrip()
                    item['else'] = 'elif' if isinstance(first, ast.If) and next_line.startswith('elif') else 'else'
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            item['name'] = node.name
            item['args'] = ', '.join(arg.arg for arg in node.args.args)
        elif isinstance(node, ast.ClassDef):
            item['name'] = node.name
        elif isinstance(node, ast.Return):
            item['value'] = text(node.value)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            item['names'] = ', '.join(alias.name for alias in node.names)
        elif isinstance(node, ast.Delete):
            item['targets'] = [text(target, 30) for target in node.targets]
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            item['names'] = ', '.join(node.names)
        statements.append(item)
    return statements, definitions


# ---- Reporting each expression as it is worked out ----

# Fields that hold code which is never run as an expression, or must stay as written.
SKIPPED_FIELDS = {
    ('arg', 'annotation'), ('FunctionDef', 'returns'), ('AsyncFunctionDef', 'returns'),
    ('AnnAssign', 'annotation'), ('FormattedValue', 'format_spec'), ('match_case', 'pattern'),
    ('FunctionDef', 'type_params'), ('AsyncFunctionDef', 'type_params'),
    ('ClassDef', 'type_params'), ('TypeAlias', 'type_params'), ('TypeAlias', 'value'),
    ('TypeAlias', 'name'),
}
UNWRAPPED = (
    ast.Constant, ast.Starred, ast.Slice, ast.FormattedValue, ast.Yield, ast.YieldFrom,
    ast.Await,
)


class Instrument(ast.NodeTransformer):
    """Rewrites the program so it reports each step as it runs.

    Each expression E becomes __ps_after__(__ps_before__(n), E). A for loop's
    items come through __ps_loop__, and a statement that stores a value is
    followed by __ps_stored__(n). None of this changes what the program does.
    """

    def __init__(self, source_map):
        self.source_map = source_map
        self.nodes = []

    def generic_visit(self, node):
        for field, old in ast.iter_fields(node):
            if (type(node).__name__, field) in SKIPPED_FIELDS:
                continue
            if isinstance(old, list):
                new = []
                for item in old:
                    if isinstance(item, ast.AST):
                        item = self.visit(item)
                    if isinstance(item, list):
                        new.extend(item)
                    else:
                        new.append(item)
                old[:] = new
            elif isinstance(old, ast.AST):
                setattr(node, field, self.visit(old))
        return node

    def visit(self, node):
        node = self.generic_visit(node)
        if isinstance(node, ast.stmt):
            return self.statement(node)
        if not isinstance(node, ast.expr) or isinstance(node, UNWRAPPED):
            return node
        context = getattr(node, 'ctx', None)
        if context is not None and not isinstance(context, ast.Load):
            return node
        if isinstance(node, ast.Tuple) and any(isinstance(item, ast.Slice) for item in node.elts):
            return node
        return self.wrap(node)

    def add(self, info):
        self.nodes.append(info)
        return len(self.nodes) - 1

    @staticmethod
    def wrapped_id(node):
        """The node number of an expression this class has wrapped, if it is one."""
        if (
            isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == AFTER
            and node.args and isinstance(node.args[0], ast.Call) and node.args[0].args
            and isinstance(node.args[0].args[0], ast.Constant)
        ):
            return node.args[0].args[0].value
        return None

    def call(self, name, arguments, located):
        made = ast.Call(ast.Name(name, ast.Load()), arguments, [])
        for item in (made, made.func, *arguments):
            if not hasattr(item, 'lineno'):
                ast.copy_location(item, located)
        return ast.copy_location(made, located)

    def wrap(self, node):
        info = {'k': type(node).__name__, 't': self.source_map.text(node), **self.source_map.where(node)}
        if isinstance(node, ast.Name):
            info['name'] = node.id
        elif isinstance(node, ast.Call):
            info['fn'] = self.source_map.text(node.func, 30)
            # Which expression is passed for each argument, so the page can show it arriving.
            info['args'] = [
                None if isinstance(argument, ast.Starred) else self.wrapped_id(argument)
                for argument in node.args
            ]
            info['kwargs'] = {
                keyword.arg: self.wrapped_id(keyword.value) for keyword in node.keywords if keyword.arg
            }
        elif isinstance(node, ast.Attribute):
            info['attr'] = node.attr
        elif isinstance(node, ast.BinOp):
            info['op'] = OPERATORS.get(type(node.op).__name__, '?')
        index = self.add(info)
        if isinstance(node, ast.BoolOp):
            operator = 'and' if isinstance(node.op, ast.And) else 'or'
            info['op'] = operator
            parts = [self.wrapped_id(value) for value in node.values]
            info['parts'] = parts
            for position, part in enumerate(parts):
                if part is not None:
                    self.nodes[part]['bool'] = {
                        'of': index, 'op': operator, 'last': position == len(parts) - 1,
                    }
        before = self.call(BEFORE, [ast.copy_location(ast.Constant(index), node)], node)
        return self.call(AFTER, [before, node], node)

    def stored(self, statement, targets, located):
        """Adds a step for storing a value: a statement to run straight after."""
        names = []
        for target in targets:
            names.extend(
                item.id for item in ast.walk(target) if isinstance(item, ast.Name)
            ) if not isinstance(target, str) else names.append(target)
        texts = [target if isinstance(target, str) else self.source_map.text(target, 30) for target in targets]
        where = self.source_map.where(located) if not isinstance(located, dict) else located
        index = self.add({
            'k': 'Store',
            'stmt': type(statement).__name__,
            'targets': texts,
            'names': names,
            'simple': all(isinstance(target, (str, ast.Name)) for target in targets),
            't': ', '.join(texts),
            **where,
        })
        marker = ast.Expr(self.call(STORED, [ast.copy_location(ast.Constant(index), statement)], statement))
        return ast.copy_location(marker, statement)

    def statement(self, node):
        if isinstance(node, (ast.If, ast.While)):
            test = self.wrapped_id(node.test)
            if test is not None:
                line = self.source_map.source.split('\n')[node.lineno - 1].lstrip()
                role = 'while' if isinstance(node, ast.While) else 'elif' if line.startswith('elif') else 'if'
                self.nodes[test]['role'] = role
                follows = False
                if node.orelse:
                    first = node.orelse[0]
                    next_line = self.source_map.source.split('\n')[first.lineno - 1].lstrip()
                    follows = 'elif' if isinstance(first, ast.If) and next_line.startswith('elif') else 'else'
                self.nodes[test]['else'] = follows
            return node
        if isinstance(node, ast.For):
            loop = self.add({
                'k': 'Loop',
                't': self.source_map.text(node.iter),
                'target': self.source_map.text(node.target, 30),
                **self.source_map.where(node.iter),
            })
            node.iter = self.call(LOOP, [ast.copy_location(ast.Constant(loop), node.iter), node.iter], node.iter)
            node.body.insert(0, self.stored(node, [node.target], node.target))
            return node
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            marker = self.stored(node, targets, targets[0])
            # Keep the value on its way to the variable, so the store step can show it.
            index = marker.value.args[0].value
            node.value = self.call(KEEP, [ast.copy_location(ast.Constant(index), node.value), node.value], node.value)
            return [node, marker]
        if isinstance(node, ast.AugAssign):
            return [node, self.stored(node, [node.target], node.target)]
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            line = self.source_map.source.split('\n')[node.lineno - 1]
            keyword = 'class' if isinstance(node, ast.ClassDef) else 'def'
            column = max(line.find(node.name, line.find(keyword) + len(keyword)), 0)
            where = {'l': node.lineno, 'c': column, 'el': node.lineno, 'ec': column + len(node.name)}
            return [node, self.stored(node, [node.name], where)]
        return node


def trace_case(code, stdin, allowed_imports_json, max_steps, emit):
    global student_is_running
    stdout = TraceCapture()
    stdin_stream = io.StringIO(stdin)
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
    serials = {}
    raising = set()
    running = []  # main.py frames, innermost last
    pending = []
    node_kinds = []
    counter = [0, 0, 0, 0]  # steps, frames seen, step limit reached, output parts sent

    def flush():
        if pending:
            printed = ''.join(stdout.parts[counter[3]:])
            counter[3] = len(stdout.parts)
            emit(json.dumps({'steps': pending, 'printed': printed}))
            pending.clear()

    def stack_of(frame):
        frames = []
        while frame is not None:
            if frame.f_code.co_filename == 'main.py' and frame in serials:
                code = frame.f_code
                frames.append({
                    'id': serials[frame],
                    'name': code.co_name,
                    'def': code.co_firstlineno,
                    # Parameters come first among a function's locals.
                    'args': code.co_argcount + code.co_kwonlyargcount
                    + bool(code.co_flags & 0x04) + bool(code.co_flags & 0x08),
                    'line': frame.f_lineno,
                    'vars': frame_variables(frame),
                })
            frame = frame.f_back
        frames.reverse()
        return frames

    def count_step():
        if counter[0] >= max_steps:
            counter[2] = 1
            raise StepLimit()
        counter[0] += 1

    def send(step):
        # Sent straight away, so a program stuck inside one slow line still
        # shows every step up to it when the page stops the worker.
        pending.append(step)
        flush()

    def record(frame, event, arg):
        count_step()
        step = {
            'e': event,
            'l': frame.f_lineno,
            'f': stack_of(frame),
            'o': stdout.chars,
            'i': stdin_stream.tell(),
        }
        if event == 'return':
            step['v'] = snap(arg, 0, frozenset())
            step['ret'] = 'yield' if frame.f_code.co_flags & 0x20 else 'return'
        elif event == 'exception':
            kind, value, _ = arg
            step['x'] = {'kind': kind.__name__, 'text': short(f'{kind.__name__}: {value}', 300)}
        send(step)

    def record_expression(event, index, value=None):
        if not running:
            return
        frame = running[-1]
        count_step()
        step = {'e': event, 'n': index, 'l': frame.f_lineno, 'o': stdout.chars, 'i': stdin_stream.tell()}
        if event in ('after', 'next') or (event == 'store' and index in kept):
            step['v'] = snap(kept.pop(index) if event == 'store' else value, 0, frozenset())
        if event in ('store', 'next') or (event == 'after' and node_kinds[index] in CHANGES_STATE):
            step['f'] = stack_of(frame)
        send(step)

    def before_expression(index):
        record_expression('before', index)
        return index

    def after_expression(index, value):
        record_expression('after', index, value)
        return value

    class LoopItems:
        # Hands a for loop its items, reporting each one, and the end.
        def __init__(self, index, iterable):
            self.index = index
            self.items = iter(iterable)

        def __iter__(self):
            return self

        def __next__(self):
            try:
                item = next(self.items)
            except StopIteration:
                record_expression('loop_end', self.index)
                raise
            record_expression('next', self.index, item)
            return item

    kept = {}

    def keep(index, value):
        kept[index] = value
        return value

    def stored(index):
        record_expression('store', index)
        kept.pop(index, None)

    allowed[BEFORE] = before_expression
    allowed[AFTER] = after_expression
    allowed[LOOP] = LoopItems
    allowed[STORED] = stored
    allowed[KEEP] = keep

    def local_trace(frame, event, arg):
        if event == 'exception':
            if issubclass(arg[0], QUIET_ERRORS):
                return local_trace
            raising.add(frame)
        elif event == 'line':
            raising.discard(frame)
        if event == 'return':
            if running and running[-1] is frame:
                running.pop()
            # A frame left by an error is not returning a value, it is unwinding.
            if frame in raising:
                raising.discard(frame)
                event = 'unwind'
            if frame.f_code.co_name != '<module>':
                record(frame, event, arg)
            serials.pop(frame, None)
        else:
            record(frame, event, arg)
        return local_trace

    def global_trace(frame, event, arg):
        if event != 'call' or frame.f_code.co_filename != 'main.py':
            return None
        counter[1] += 1
        serials[frame] = counter[1]
        running.append(frame)
        if frame.f_code.co_name != '<module>':
            record(frame, 'call', arg)
        return local_trace

    saved = sys.stdin, sys.stdout, sys.stderr
    sys.stdin, sys.stdout, sys.stderr = stdin_stream, stdout, TraceCapture()
    try:
        tree = ast.parse(code, 'main.py')
        reject_blocked_code(tree)
        source_map = SourceMap(code)
        statements, definitions = describe_statements(tree, source_map)
        instrument = Instrument(source_map)
        tree = ast.fix_missing_locations(instrument.visit(tree))
        node_kinds.extend(node['k'] for node in instrument.nodes)
        emit(json.dumps({'meta': {
            'nodes': instrument.nodes,
            'statements': statements,
            'definitions': definitions,
        }}))
        program = compile(tree, 'main.py', 'exec')
        student_is_running = True
        sys.settrace(global_trace)
        try:
            exec(program, scope, scope)
        finally:
            sys.settrace(None)
            student_is_running = False
    except StepLimit:
        verdict = 'step_limit'
    except OutputLimit:
        verdict = 'output_limit'
    except MemoryError:
        verdict = 'memory_limit'
    except BaseException as caught:
        if isinstance(caught.__context__, StepLimit):
            verdict = 'step_limit'
        else:
            verdict = 'runtime_error'
            error = describe(caught)
    finally:
        sys.stdin, sys.stdout, sys.stderr = saved
    if stdout.exceeded:
        verdict = 'output_limit'
    elif counter[2]:
        verdict = 'step_limit'
    flush()
    final = [
        [name, snap(value, 0, frozenset())]
        for name, value in list(scope.items())
        if not name.startswith('__')
    ]
    result = json.dumps({
        'verdict': verdict,
        'stdout': ''.join(stdout.parts),
        'error': error,
        'final': final,
        'read': stdin_stream.tell(),
    })
    scope.clear()
    serials.clear()
    raising.clear()
    running.clear()
    del scope, stdout, allowed
    gc.collect()
    return result
`;

/**
 * @param {(options?: object) => Promise<any>} loadPyodide
 * @param {object} [options] Extra options for loadPyodide.
 * @param {{ tracer?: boolean }} [features] `tracer` adds `trace`, for the debugger.
 */
export async function createSandbox(loadPyodide, options = {}, features = {}) {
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
  if (features.tracer) pyodide.runPython(TRACER);
  const runCase = pyodide.globals.get('run_case');
  const traceCase = features.tracer ? pyodide.globals.get('trace_case') : null;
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

    /**
     * Records a program line by line for the debugger. `emit` receives the
     * steps and new output as JSON while the program runs, so a recording survives the
     * worker being terminated part way through.
     * @param {(chunk: string) => void} emit
     * @returns {{verdict: string, stdout: string, error: object | null}}
     */
    trace(code, stdin, memoryMb, allowedImports, maxSteps, emit) {
      if (!traceCase) throw new Error('This sandbox was created without the tracer.');
      heapCap = Math.ceil((baseline + memoryMb * MIB) * GROWTH_SLACK);
      growthDenied = false;
      let result;
      try {
        result = JSON.parse(
          traceCase(code, stdin, JSON.stringify(allowedImports), maxSteps, emit),
        );
      } catch {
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
      if (growthDenied) result = { ...result, verdict: 'memory_limit', error: null };
      return result;
    },
  };
}
