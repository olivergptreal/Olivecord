"""Bundle OliveCord into one self-contained HTML file: python3 tools/build_single.py"""
import base64, json, os, re, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, 'olivecord.html')
read = lambda f: open(os.path.join(root, f), encoding='utf-8').read()
fav = 'data:image/svg+xml;base64,' + base64.b64encode(read('favicon.svg').encode()).decode()
css = read('style.css').replace('url(favicon.svg)', f'url("{fav}")')
mime = {'.png': 'image/png', '.svg': 'image/svg+xml'}
decos = {os.path.splitext(f)[0]: f'data:{mime[os.path.splitext(f)[1]]};base64,' + base64.b64encode(open(os.path.join(root, 'decorations', f), 'rb').read()).decode()
         for f in sorted(os.listdir(os.path.join(root, 'decorations'))) if os.path.splitext(f)[1] in mime}
js = read('app.js').replace('</script', '<\\/script')
html = read('index.html')
html = re.sub(r'<link rel="icon"[^>]*>', f'<link rel="icon" href="{fav}" type="image/svg+xml">', html)
html = re.sub(r'<link rel="stylesheet" href="style\.css[^"]*">', lambda m: '<style>\n' + css + '\n</style>', html)
html = re.sub(r'<script type="module" src="app\.js[^"]*"></script>',
              lambda m: '<script>window.OLIVECORD_DECOS = ' + json.dumps(decos) + ';</script>\n  <script type="module">\n' + js + '\n</script>', html)
open(out, 'w', encoding='utf-8').write(html)
print(out, round(os.path.getsize(out) / 1024), 'KB')
