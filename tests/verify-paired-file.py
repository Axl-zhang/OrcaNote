"""Exercise the paired stdio framing and remote compare-before-save without SSH."""
import base64
import hashlib
import json
import os
import random
import struct
from pathlib import Path
import subprocess
import sys
import tempfile
import zlib

if os.name != 'posix':
    raise SystemExit("Run on Linux (the paired execution host).")

source = (Path(__file__).resolve().parents[1] / 'src/paired_agent.py').read_text()
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / 'sample.ipynb'
    notebook = {'nbformat':4,'nbformat_minor':5,'metadata':{},'cells':[]}
    path.write_text(json.dumps(notebook))
    config = dict(root=directory,path=path.name,tag='test',bridge='')
    proc = subprocess.Popen([sys.executable,'-u','-c','CONFIG='+repr(config)+'\n'+source],
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    def request(op, **fields):
        payload = base64.b64encode(zlib.compress(json.dumps(dict(op=op,**fields)).encode())).decode()
        if len(payload)>12000:
            proc.stdin.write('S|'+payload[:12000]+'\n')
            payload=payload[12000:]
            while len(payload)>12000:
                proc.stdin.write('P|'+payload[:12000]+'\n')
                payload=payload[12000:]
        proc.stdin.write('Q|'+payload+'\n');proc.stdin.flush()
        content=''
        while True:
            block=''
            while (line:=proc.stdout.readline().strip()) != 'END|test':
                assert line.startswith('NB|'), line
                block+=line[3:]
            content+=block[1:]
            if block[0]=='0':break
            proc.stdin.write('NEXT\n');proc.stdin.flush()
        return json.loads(zlib.decompress(base64.b64decode(content)))
    try:
        assert proc.stdout.readline().strip()=='READY|test'
        rev=request('info')['value']['sha']
        assert hashlib.sha256(path.read_bytes()).hexdigest()==rev
        assert json.loads(request('read')['value'])==notebook
        def png_chunk(tag, content):
            return struct.pack('>I', len(content))+tag+content+struct.pack('>I',zlib.crc32(tag+content))
        side = 750
        rows = random.Random(7).randbytes(side*side*3)
        scan = b''.join(b'\x00'+rows[i:i+side*3] for i in range(0,len(rows),side*3))
        png = (b'\x89PNG\r\n\x1a\n'+png_chunk(b'IHDR', struct.pack('>2I5B',side,side,8,2,0,0,0))
               +png_chunk(b'IDAT',zlib.compress(scan))+png_chunk(b'IEND',b''))
        notebook['cells']=[dict(cell_type='code',source='print("中文🧪")',metadata={},execution_count=1,
                                outputs=[dict(output_type='display_data',metadata={},data={'image/png':base64.b64encode(png).decode()})])]
        notebook['metadata']['title']='中文🧪'*18000
        text=json.dumps(notebook,ensure_ascii=False,indent=1)+'\n'
        checksum=hashlib.sha256(text.encode()).hexdigest()
        assert 'checksum' in request('save',sha=rev,text=text,hash='0'*64)['error']
        assert hashlib.sha256(path.read_bytes()).hexdigest()==rev
        saved=request('save',sha=rev,text=text,hash=checksum)['value']
        assert saved==checksum==hashlib.sha256(path.read_bytes()).hexdigest()
        assert request('read')['value']==text
        path.write_text('external editor')
        conflict=request('save',sha=saved,text=text,hash=checksum)['error']
        assert 'changed' in conflict and path.read_text()=='external editor'
        recovery=next(path.parent.glob('.orca-recovery-*.ipynb'))
        assert hashlib.sha256(recovery.read_bytes()).hexdigest()==saved
        print('Unicode + PNG (%d UTF-8 bytes), segmented read/write, checksum rejection, guarded atomic save and conflict recovery passed.'%len(text.encode()))
    finally:
        proc.stdin.write('QUIT\n');proc.stdin.flush();proc.wait(timeout=5)

