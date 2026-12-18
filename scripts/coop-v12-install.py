"""Extract a downloaded GitHub Actions package into a fresh user test folder."""
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

home = Path('/mnt/c/Users/Asik-Surface')
names = {'14':'Coop-V14-Windows-Test-Host','13':'Coop-V13-Windows-Test-Host','11.18':'Coop-V11.15-Windows-Live-Probe', '12':'Coop-V12-Windows-Test-Host'}
if len(sys.argv) not in (2,3) or sys.argv[1] not in names:
    raise SystemExit('Usage: python3 scripts/coop-v12-install.py 11.18|12|13|14 [zip_path]')
version = sys.argv[1]
folder = home/'Documents'/'PeaSyo-Coop-Test'/('V'+version)
if folder.exists():
    raise SystemExit('Test folder already exists. Move it aside or run the offline test directly.')
zips = ([Path(sys.argv[2])] if len(sys.argv)==3 else
        list((home/'Downloads').glob(names[version]+'*.zip')))
if len(zips)!=1:
    raise SystemExit('Specify the exact downloaded ZIP path as the second argument.')
archive=zips[0]
print('ZIP_SHA256='+hashlib.sha256(archive.read_bytes()).hexdigest(),flush=True)
folder.parent.mkdir(exist_ok=True,parents=True)
with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
    staging=Path(tmp)/'staged'
    staging.mkdir()
    with zipfile.ZipFile(archive) as z:
        if sum(f.file_size for f in z.infolist())>128*1024*1024:
            raise SystemExit('Unexpected package size.')
        for f in z.infolist():
            name=f.filename
            if (not name.isascii() or not all(c.isalnum() or c in '-_.' for c in name)
                or not (name=='v11_live_session_probe.exe' or name.lower().endswith('.dll'))):
                raise SystemExit('Unexpected archive entry.')
            with (staging/name).open('xb') as out:
                out.write(z.read(f))
    if not (staging/'v11_live_session_probe.exe').is_file():
        raise SystemExit('Probe missing.')
    staging.rename(folder)
raise SystemExit(subprocess.call(['node',str(Path(__file__).with_name('coop-v12.cjs')),version,'offline']))
