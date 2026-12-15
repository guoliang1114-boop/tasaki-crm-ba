import io, os, re, json, shutil, sys

SRC = sys.argv[1]      # canvas project folder (canvas.json + *.dc.html)
FONTS = sys.argv[2]    # folder with the woff2 files
OUT = sys.argv[3]      # docs/UI Design
RUNTIME = sys.argv[4]  # support.js

BLOBS = {
    'ee24d5b84afaf456046929223d34209c': 'TasakiSans-Regular.woff2',
    '7e431478356e4f6a1bda7c1e83bc5e66': 'TasakiSans-Bold.woff2',
    '5ccd7c9a1296218467017d9d42da185c': 'TasakiSerif-Regular.woff2',
    '47dc49f5753e0e6a6e50c10f99ac2599': 'TasakiSerif-Bold.woff2',
}

def rd(p): return io.open(p, encoding='utf-8').read()
def wr(p, s):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

def fix_fonts(s, prefix):
    for k, v in BLOBS.items():
        s = s.replace('/_blob/' + k, prefix + v)
    return s

def parse(path):
    raw = rd(path)
    title = re.search(r'<title>(.*?)</title>', raw, re.S).group(1)
    helmet = re.search(r'<helmet>(.*?)</helmet>', raw, re.S)
    helmet = helmet.group(1).strip() if helmet else ''
    body = re.search(r'<x-dc>(.*?)</x-dc>', raw, re.S).group(1)
    body = re.sub(r'<helmet>.*?</helmet>', '', body, flags=re.S).strip()
    m = re.search(r"<script type=\"text/x-dc\" data-dc-script data-props='(.*?)'>(.*?)</script>", raw, re.S)
    props, code = m.group(1), m.group(2).strip()
    tpl = body
    tpl = re.sub(r'<sc-for\b', '<template data-for', tpl)
    tpl = tpl.replace('</sc-for>', '</template>')
    tpl = re.sub(r'<sc-if\b', '<template data-if', tpl)
    tpl = tpl.replace('</sc-if>', '</template>')
    imports = sorted(set(re.findall(r'<dc-import name="([^"]+)"', tpl)))
    return dict(title=title, helmet=helmet, tpl=tpl, props=props, code=code, imports=imports, raw=raw)

canvas = json.loads(rd(os.path.join(SRC, 'canvas.json')))
files = [f for f in canvas['order'] if f.endswith('.dc.html')]
parsed = {f: parse(os.path.join(SRC, f)) for f in files}

if os.path.isdir(OUT):
    for sub in ('pages', 'source', 'fonts'):
        shutil.rmtree(os.path.join(OUT, sub), ignore_errors=True)
os.makedirs(OUT, exist_ok=True)

# fonts
os.makedirs(os.path.join(OUT, 'fonts'), exist_ok=True)
for v in BLOBS.values():
    shutil.copy(os.path.join(FONTS, v), os.path.join(OUT, 'fonts', v))

# source (original canvas files, untouched)
for f in files + ['canvas.json']:
    os.makedirs(os.path.join(OUT, 'source'), exist_ok=True)
    shutil.copy(os.path.join(SRC, f), os.path.join(OUT, 'source', f))

# runnable previews
os.makedirs(os.path.join(OUT, 'pages'), exist_ok=True)
shutil.copy(RUNTIME, os.path.join(OUT, 'pages', 'support.js'))

for f, p in parsed.items():
    comps = ''
    for name in p['imports']:
        c = parsed[name + '.dc.html']
        comps += '<template id="dc-comp-%s">%s</template>\n' % (name, c['tpl'])
        comps += "<script type=\"text/x-dc\" data-comp=\"%s\" data-props='%s'>\n%s\n</script>\n" % (name, c['props'], c['code'])
    html = ('<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<title>%s</title>\n%s\n<script src="support.js"></script>\n</head>\n<body>\n'
            '<template id="dc-tpl">\n%s\n</template>\n%s'
            "<script type=\"text/x-dc\" id=\"dc-logic\" data-props='%s'>\n%s\n</script>\n"
            '<div id="dc-root"></div>\n</body>\n</html>\n') % (
        p['title'], fix_fonts(p['helmet'], '../fonts/'), p['tpl'], comps, p['props'], p['code'])
    wr(os.path.join(OUT, 'pages', f), html)

# index.html
pages = canvas.get('pages', [])
groups = []
for pg in pages:
    items = [(f, canvas['boards'][f]) for f in files if canvas['boards'][f].get('page') == pg['id']]
    groups.append((pg['name'], items))

def card(f, b):
    w, h = b['w'], b['h']
    if w < 300:
        sc, vh = 0.5, min(h, 600)
    elif w <= 400:
        sc, vh = 0.5, min(h, 844)
    else:
        sc, vh = 0.25, 900
    cw, ch = int(w * sc), int(vh * sc)
    return ('<a class="card" href="pages/%s" target="_blank">'
            '<div class="thumb" style="width:%dpx;height:%dpx"><iframe src="pages/%s" loading="lazy" tabindex="-1" '
            'style="width:%dpx;height:%dpx;transform:scale(%s)"></iframe></div>'
            '<div class="name">%s</div><div class="file">%s</div></a>') % (
        f, cw, ch, f, w, vh, sc, b.get('title', f), f)

sections = ''
for name, items in groups:
    sections += '<section><h2>%s <span>%d 页</span></h2><div class="grid">%s</div></section>\n' % (
        name, len(items), ''.join(card(f, b) for f, b in items))

index = '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>TASAKI CRM · UI Design</title>
<style>
@font-face{font-family:'Tasaki Sans';src:url(fonts/TasakiSans-Regular.woff2) format('woff2');font-weight:400}
@font-face{font-family:'Tasaki Serif';src:url(fonts/TasakiSerif-Regular.woff2) format('woff2');font-weight:400}
body{margin:0;background:#F7F7F7;color:#323232;font-family:'Tasaki Sans','PingFang SC','Microsoft YaHei',sans-serif}
header{background:#FFFFFF;border-bottom:3px solid #E3F0EA;padding:28px 48px}
.logo{font-family:'Tasaki Serif',serif;font-size:28px;letter-spacing:.32em}
header p{margin:10px 0 0;font-size:13px;color:#737373}
main{padding:16px 48px 64px}
h2{font-size:20px;font-weight:400;margin:40px 0 16px}
h2 span{font-size:13px;color:#737373;margin-left:8px}
.grid{display:flex;flex-wrap:wrap;gap:24px}
.card{display:block;background:#FFFFFF;padding:12px;color:#323232;text-decoration:none;border:1px solid #EEEEEE}
.card:hover{border-color:#323232}
.thumb{overflow:hidden;background:#F5F5F5;position:relative}
.thumb iframe{border:0;transform-origin:0 0;pointer-events:none;position:absolute;left:0;top:0}
.name{font-size:14px;margin-top:10px}
.file{font-size:11px;color:#737373;margin-top:2px}
</style>
</head>
<body>
<header><div class="logo">TASAKI</div><p>CRM 三端页面设计 · 共 %d 页 · 点击缩略图在新标签页打开可交互页面</p></header>
<main>
%s</main>
</body>
</html>
''' % (len(files), sections)
wr(os.path.join(OUT, 'index.html'), index)
print('exported', len(files), 'pages to', OUT)
