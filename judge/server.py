"""Local PySprout judge. Runs real Python with finite time, memory and output."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse, ctypes, ipaddress, json, math, os, subprocess, sys, threading, time
from urllib.parse import parse_qs, urlparse
import re

TIME_LIMIT = 2.0
MEMORY_LIMIT = 64 * 1024 * 1024
OUTPUT_LIMIT = 64 * 1024
RUNNER = Path(__file__).with_name('runner.py')
BANK_ROOT = Path(__file__).resolve().parent.parent / 'question-bank'
SLOTS = threading.BoundedSemaphore(4)

REVIEW_RESOURCES = (
    ({'modulo', 'remainder', 'integer division', 'division', 'arithmetic', 'integers', 'floats', 'decimals'},
     {'label': 'Review numbers and operators in Python', 'url': 'https://docs.python.org/3/tutorial/introduction.html#using-python-as-a-calculator'}),
    ({'strings', 'slicing', 'indexing', 'case conversion', 'formatting', 'replacement'},
     {'label': 'Review text in Python', 'url': 'https://docs.python.org/3/tutorial/introduction.html#text'}),
    ({'conditionals', 'if', 'elif', 'else', 'and', 'or', 'not equal', 'equality', 'comparison', 'comparisons', 'boolean logic'},
     {'label': 'Review choices in Python', 'url': 'https://docs.python.org/3/tutorial/controlflow.html#if-statements'}),
    ({'for loop', 'for loops', 'while loop', 'while loops', 'loops', 'range', 'counter', 'accumulator', 'sentinel'},
     {'label': 'Review loops in Python', 'url': 'https://docs.python.org/3/tutorial/controlflow.html'}),
    ({'lists', 'tuples', 'sets', 'dictionaries', 'sorting'},
     {'label': 'Review collections in Python', 'url': 'https://docs.python.org/3/tutorial/datastructures.html'}),
)

def review_resource(concepts):
    lowered = {str(concept).lower() for concept in concepts}
    for matches, resource in REVIEW_RESOURCES:
        if lowered & matches:
            return resource
    return None

def load_bank():
    public = json.loads((BANK_ROOT / 'questions.json').read_text(encoding='utf-8'))
    private = json.loads((BANK_ROOT / 'private.json').read_text(encoding='utf-8'))
    public_ids = {question['id'] for question in public}
    if public_ids != set(private):
        raise RuntimeError('Public and private question IDs do not match')
    for question_id, data in private.items():
        visible_count = sum(test.get('visibility') == 'visible' for test in data.get('tests', []))
        if visible_count < 2:
            raise RuntimeError(f'{question_id} needs at least two visible tests')
    return public, private

PUBLIC_QUESTIONS, PRIVATE_QUESTIONS = load_bank()

class MemoryCounters(ctypes.Structure):
    _fields_=[('cb',ctypes.c_ulong),('PageFaultCount',ctypes.c_ulong),
      ('PeakWorkingSetSize',ctypes.c_size_t),('WorkingSetSize',ctypes.c_size_t),
      ('QuotaPeakPagedPoolUsage',ctypes.c_size_t),('QuotaPagedPoolUsage',ctypes.c_size_t),
      ('QuotaPeakNonPagedPoolUsage',ctypes.c_size_t),('QuotaNonPagedPoolUsage',ctypes.c_size_t),
      ('PagefileUsage',ctypes.c_size_t),('PeakPagefileUsage',ctypes.c_size_t)]

def memory_bytes(pid):
    if os.name != 'nt': return 0
    PROCESS_QUERY_INFORMATION, PROCESS_VM_READ = 0x0400, 0x0010
    handle=ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_INFORMATION|PROCESS_VM_READ,False,pid)
    if not handle:return 0
    counters=MemoryCounters();counters.cb=ctypes.sizeof(counters)
    try:
      ok=ctypes.windll.psapi.GetProcessMemoryInfo(handle,ctypes.byref(counters),counters.cb)
      return counters.WorkingSetSize if ok else 0
    finally: ctypes.windll.kernel32.CloseHandle(handle)

def normalize(value): return ' '.join(value.replace('\r','').split())

def friendly_message(verdict, stderr):
    if verdict=='time_limit':return 'Your program kept running for too long. Check for a loop that never ends.'
    if verdict=='memory_limit':return 'Your program used too much memory. Check whether a list or other value is growing too large.'
    if verdict=='output_limit':return 'Your program printed too much text. Check for a loop that prints forever.'
    if verdict!='runtime_error':return 'Your output did not match the expected answer.'
    lines=[line.strip() for line in stderr.splitlines() if line.strip()]
    last=lines[-1] if lines else 'Python could not run this code.'
    matches=re.findall(r'File "main.py", line (\d+)',stderr)
    beginner_notes = {
      'NameError': 'Python does not know this name. Check its spelling and whether it has been given a value.',
      'SyntaxError': 'Python could not understand this line. Check brackets, quotes, colons and indentation nearby.',
      'IndentationError': 'Python expected the blocks of code to line up differently. Check the spaces at the start of nearby lines.',
      'ValueError': 'Python could not turn one of the input values into the type your code requested.',
      'TypeError': 'This operation was used with a kind of value it does not support.',
      'IndexError': 'Your code tried to use a position outside the available text or list.',
      'ZeroDivisionError': 'Your code tried to divide by zero.',
    }
    kind = next((name for name in beginner_notes if name in last), None)
    detail = f'{last} {beginner_notes[kind]}' if kind else last
    return f'Line {matches[-1]}: {detail}' if matches else detail

def run_case(code, stdin):
    with TemporaryDirectory(prefix='pysprout-') as folder:
      root=Path(folder); source=root/'submission.py'; inp=root/'input.txt'; out=root/'output.txt'; err=root/'error.txt'
      source.write_text(code,encoding='utf-8');inp.write_text(stdin,encoding='utf-8')
      started=time.perf_counter(); peak=0
      with inp.open('rb') as fi,out.open('wb') as fo,err.open('wb') as fe:
        flags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0
        proc=subprocess.Popen(
          [sys.executable, '-I', '-S', '-B', str(RUNNER), str(source),
           str(MEMORY_LIMIT), str(OUTPUT_LIMIT), str(math.ceil(TIME_LIMIT) + 1)],
          stdin=fi, stdout=fo, stderr=fe, cwd=root, creationflags=flags,
        )
        verdict='passed'
        while proc.poll() is None:
          elapsed=time.perf_counter()-started;peak=max(peak,memory_bytes(proc.pid))
          if elapsed>TIME_LIMIT: verdict='time_limit';proc.kill();break
          if peak>MEMORY_LIMIT: verdict='memory_limit';proc.kill();break
          if out.exists() and out.stat().st_size>OUTPUT_LIMIT: verdict='output_limit';proc.kill();break
          time.sleep(.01)
        proc.wait()
      elapsed_ms=round((time.perf_counter()-started)*1000)
      stdout=out.read_text(encoding='utf-8',errors='replace')[:OUTPUT_LIMIT]
      stderr=err.read_text(encoding='utf-8',errors='replace')[:4000]
      if verdict=='passed' and proc.returncode!=0:
        verdict='output_limit' if out.stat().st_size >= OUTPUT_LIMIT else 'runtime_error'
      return {'verdict':verdict,'stdout':stdout,'stderr':stderr,'time_ms':elapsed_ms,'memory_kb':round(peak/1024)}

class Handler(BaseHTTPRequestHandler):
    def allowed_origin(self):
      origin=self.headers.get('Origin')
      if not origin:return None
      try:
        origin_host=urlparse(origin).hostname or ''
        request_host=(self.headers.get('Host') or '').split(':')[0]
        if origin_host in ('localhost','127.0.0.1','::1') or origin_host==request_host:return origin
        if ipaddress.ip_address(origin_host).is_private:return origin
      except ValueError:pass
      return None
    def send_json_headers(self,status=200):
      self.send_response(status);self.send_header('Content-Type','application/json');origin=self.allowed_origin()
      if origin:self.send_header('Access-Control-Allow-Origin',origin);self.send_header('Vary','Origin')
      self.send_header('Access-Control-Allow-Headers','content-type');self.end_headers()
    def do_OPTIONS(self): self.send_json_headers(204)
    def do_GET(self):
      global PUBLIC_QUESTIONS, PRIVATE_QUESTIONS
      PUBLIC_QUESTIONS, PRIVATE_QUESTIONS = load_bank()
      if self.headers.get('Origin') and not self.allowed_origin():
        self.send_json_headers(403);self.wfile.write(b'{"error":"Origin is not on the local network"}');return
      request=urlparse(self.path)
      if request.path=='/questions':
        payload=PUBLIC_QUESTIONS
      elif request.path=='/help':
        query=parse_qs(request.query);question=(query.get('question') or [''])[0];kind=(query.get('kind') or [''])[0]
        if question not in PRIVATE_QUESTIONS or kind not in ('hint','solution'):
          self.send_json_headers(404);self.wfile.write(b'{"error":"Help item not found"}');return
        payload={
          'question':question,
          'kind':kind,
          'content':PRIVATE_QUESTIONS[question][kind],
          'review':review_resource(PRIVATE_QUESTIONS[question].get('concepts', [])) if kind == 'hint' else None,
        }
      elif request.path in ('/','/health'):
        payload={'ok':True,'python':sys.version.split()[0],'questions':len(PUBLIC_QUESTIONS)}
      else:
        self.send_json_headers(404);self.wfile.write(b'{"error":"Not found"}');return
      self.send_json_headers();self.wfile.write(json.dumps(payload).encode())
    def do_POST(self):
      global PUBLIC_QUESTIONS, PRIVATE_QUESTIONS
      PUBLIC_QUESTIONS, PRIVATE_QUESTIONS = load_bank()
      if self.path!='/judge':self.send_json_headers(404);return
      if self.headers.get('Origin') and not self.allowed_origin():self.send_json_headers(403);self.wfile.write(b'{"error":"Origin is not on the local network"}');return
      if not SLOTS.acquire(blocking=False):self.send_json_headers(429);self.wfile.write(b'{"error":"Judge is busy; try again shortly"}');return
      try:
        length=int(self.headers.get('content-length','0'))
        if length>20000:raise ValueError('Submission is too large')
        body=json.loads(self.rfile.read(length));problem=body.get('problem');code=body.get('code','');mode=body.get('mode','submit')
        if problem not in PRIVATE_QUESTIONS or not isinstance(code,str) or mode not in ('sample','submit'):raise ValueError('Invalid submission')
        all_tests=PRIVATE_QUESTIONS[problem]['tests']
        tests=[test for test in all_tests if test['visibility']=='visible'] if mode=='sample' else all_tests
        results=[]
        for test in tests:
          stdin=test['input'];expected=test['expectedOutput'];visible=test['visibility']=='visible'
          result=run_case(code,stdin);passed=result['verdict']=='passed' and normalize(result['stdout'])==normalize(expected)
          if result['verdict']=='passed' and not passed:result['verdict']='wrong_answer'
          result['message']=friendly_message(result['verdict'],result['stderr']) if not passed else None
          if not visible:
            result['stdout']='';result['stderr']=''
          result.update({'passed':passed,'visible':visible,'stdin':stdin if visible else None,'expected':expected if visible else None})
          results.append(result)
          if not passed and mode!='sample':break
        payload={'accepted':len(results)==len(tests) and all(r['passed'] for r in results),'results':results,'limits':{'time_seconds':TIME_LIMIT,'memory_mb':MEMORY_LIMIT//1024//1024}}
        self.send_json_headers();self.wfile.write(json.dumps(payload).encode())
      except Exception as exc:
        self.send_json_headers(400);self.wfile.write(json.dumps({'error':str(exc)}).encode())
      finally:SLOTS.release()
    def log_message(self,fmt,*args): print('[judge]',fmt%args)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--host',default='127.0.0.1');parser.add_argument('--port',type=int,default=8789);args=parser.parse_args()
    print(f'PySprout judge listening on http://{args.host}:{args.port}')
    ThreadingHTTPServer((args.host,args.port),Handler).serve_forever()
