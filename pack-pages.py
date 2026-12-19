"""Pack an already built tavern for Pages Direct Upload, using the local Vite installation."""
from pathlib import Path
from subprocess import run
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent
dist = root / 'apps/tavern/dist'
assert (dist / 'index.html').is_file(), 'Build the frontend first'
build = """
import {build} from 'vite';
await build({ configFile:false, publicDir:false, build:{
  target:'es2022', outDir:'out/pages', emptyOutDir:true, minify:false,
  lib:{entry:'packages/worker-cloudflare/src/pages.ts',formats:['es'],fileName:()=>'_worker.js'}
}});
"""
run(['node', '--input-type=module', '-e', build], cwd=root, check=True)
target = root / 'release/minist-pages.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for asset in sorted(dist.rglob('*')):
        if asset.is_file():
            archive.write(asset, asset.relative_to(dist).as_posix())
    archive.write(root / 'out/pages/_worker.js', '_worker.js')
    archive.write(root / 'LICENSE', 'LICENSE.txt')
print(target)

