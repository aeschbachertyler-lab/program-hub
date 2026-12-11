# Builds kick-tracker/index.html from shell.html + math.js + app.js. Run: python3 kick-tracker/src/build.py
import pathlib
d = pathlib.Path(__file__).parent
html = (d / 'shell.html').read_text().replace('/*MATH*/', (d / 'math.js').read_text()).replace('/*APP*/', (d / 'app.js').read_text())
(d.parent / 'index.html').write_text(html)
print('built', d.parent / 'index.html')
