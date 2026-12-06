"""Minimal Python runner for beginner problems. Security boundary: its container."""
import builtins
import sys

try:
    import resource
except ImportError:  # Windows uses the parent process monitor instead.
    resource = None

SAFE_NAMES = {
    'abs','all','any','bool','chr','dict','enumerate','float','input','int','len',
    'list','map','max','min','ord','print','range','reversed','round','set','sorted',
    'str','sum','tuple','zip','Exception','ValueError','TypeError','ArithmeticError',
}

def blocked(event, _args):
    prefixes = ('open', 'os.', 'socket.', 'subprocess.', 'ctypes.', 'winreg.',
                'shutil.', 'pathlib.', 'tempfile.', 'urllib.', 'http.', 'webbrowser.')
    if event.startswith(prefixes):
        raise PermissionError(f'Operation blocked by judge: {event}')

def main():
    source_path = sys.argv[1]
    if resource is not None:
        memory_limit = int(sys.argv[2])
        output_limit = int(sys.argv[3])
        cpu_limit = int(sys.argv[4])
        resource.setrlimit(resource.RLIMIT_AS, (memory_limit, memory_limit))
        resource.setrlimit(resource.RLIMIT_FSIZE, (output_limit, output_limit))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_limit, cpu_limit))
    with open(source_path, 'r', encoding='utf-8') as handle:
        source = handle.read()
    code = compile(source, 'main.py', 'exec')
    safe_builtins = {name: getattr(builtins, name) for name in SAFE_NAMES}
    safe_builtins['__build_class__'] = builtins.__build_class__
    sys.addaudithook(blocked)
    scope = {'__builtins__': safe_builtins, '__name__': '__main__'}
    exec(code, scope, scope)

if __name__ == '__main__':
    main()
