# Builds kick-tracker/index.html from shell.html + math.js + app.js + mp4box.all.min.js (MP4 reader, BSD-3 licence, gpac/mp4box.js 0.5.3). Run: python3 kick-tracker/src/build.py
import pathlib, datetime
d = pathlib.Path(__file__).parent
ver = datetime.datetime.now().strftime('%b %d %H:%M')
html = (d / 'shell.html').read_text().replace('/*VER*/', ver).replace('/*MATH*/', (d / 'math.js').read_text()).replace('/*APP*/', (d / 'app.js').read_text()).replace('/*MP4BOX*/', (d / 'mp4box.all.min.js').read_text())
(d.parent / 'index.html').write_text(html)
print('built', d.parent / 'index.html', ver)
