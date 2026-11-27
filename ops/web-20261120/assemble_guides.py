"""Approved four-guide addition; existing uninstall/verification/product bytes retained."""
import argparse
import hashlib
from html import escape, unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlsplit, unquote
import xml.etree.ElementTree as ET
from assemble_uninstall import pack, digest

STORE = 'https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime'
SLUGS = ['onetab-alternative', 'session-buddy-alternative', 'find-closed-unread-tabs', 'local-tab-history-vs-session-restore']
DESCRIPTIONS = {
    'onetab-alternative': 'Compare a saved tab list with a local reading library. Find collected unread links by website or date without restoring every tab.',
    'session-buddy-alternative': 'Choose between session restoration and finding unfinished reading. Understand what Shiye records locally and what it cannot restore.',
    'find-closed-unread-tabs': 'Find a closed unread tab that Shiye has already collected, using a website, a date or a remembered word.',
    'local-tab-history-vs-session-restore': 'Decide whether you need a collected reading link or an entire browser session, and understand local storage and backup limits.'}


def inline(text):
    text = escape(text, quote=True)
    def link(match):
        label, url = match.groups()
        raw = unescape(url)
        assert raw.startswith('/en/guides/') or raw == STORE
        extra = ' target="_blank" rel="noopener noreferrer"' if raw.startswith('https:') else ''
        return '<a href="' + escape(raw, quote=True) + '"' + extra + '>' + label + '</a>'
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', link, text)
    text = re.sub(r'\*([^*]+)\*', r'<em>\1</em>', text)
    return text


def markdown(text):
    lines = [line for line in text.splitlines() if not line.startswith('![')]
    out, i = [], 1
    while i < len(lines):
        line = lines[i].strip()
        if not line:
            i += 1; continue
        if line.startswith('### '):
            out.append('<h2>' + inline(line[4:]) + '</h2>'); i += 1; continue
        if line.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].strip().startswith('|'):
                cells = [x.strip() for x in lines[i].strip().strip('|').split('|')]
                if not all(re.fullmatch(r':?-+:?', x) for x in cells): rows.append(cells)
                i += 1
            out.append('<div class="guide-table" role="region" aria-label="Comparison table" tabindex="0"><table><thead><tr>' + ''.join('<th scope="col">'+inline(x)+'</th>' for x in rows[0]) + '</tr></thead><tbody>' + ''.join('<tr>'+''.join('<td>'+inline(x)+'</td>' for x in row)+'</tr>' for row in rows[1:]) + '</tbody></table></div>')
            continue
        if re.match(r'\d+\. ', line):
            items = []
            while i < len(lines) and re.match(r'\d+\. ', lines[i].strip()):
                items.append(re.sub(r'^\d+\. ', '', lines[i].strip())); i += 1
            out.append('<ol>' + ''.join('<li>'+inline(x)+'</li>' for x in items) + '</ol>'); continue
        paragraph = [line]; i += 1
        while i < len(lines) and lines[i].strip() and not lines[i].startswith(('### ', '|')) and not re.match(r'\d+\. ', lines[i]):
            paragraph.append(lines[i].strip()); i += 1
        out.append('<p>' + inline(' '.join(paragraph)) + '</p>')
    return ''.join(out)


class Links(HTMLParser):
    def __init__(self): super().__init__(); self.hrefs=[]; self.ids=set()
    def handle_starttag(self, tag, attrs):
        data=dict(attrs)
        if data.get('id'): self.ids.add(data['id'])
        if tag=='a' and data.get('href'):self.hrefs.append(data['href'])


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--base',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);parser.add_argument('--package',type=Path,required=True);args=parser.parse_args()
    before=json.loads((args.base/'deploy-manifest.json').read_text());assert len(before)==66 and 'feedback/uninstall/index.html' in before
    shutil.copytree(args.base,args.output)
    template=(args.base/'en/guides/save-unread-tabs/index.html').read_text()
    header=re.search(r'<header\b.*?</header>',template,re.S).group();footer=re.search(r'<footer\b.*?</footer>',template,re.S).group()
    titles={}
    for slug in SLUGS:
        draft=(Path(__file__).parent/'guides'/f'{slug}.md').read_text();assert draft.startswith('# ') and 'By the maker of Shiye' in draft
        title=draft.splitlines()[0][2:];titles[slug]=title;url=f'https://shiye.app/en/guides/{slug}/'
        head='<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+' | Shiye</title><meta name="description" content="'+escape(DESCRIPTIONS[slug],quote=True)+'"><meta name="robots" content="index,follow"><link rel="canonical" href="'+url+'"><link rel="alternate" hreflang="en" href="'+url+'"><meta property="og:type" content="article"><meta property="og:locale" content="en_US"><meta property="og:title" content="'+escape(title,quote=True)+'"><meta property="og:description" content="'+escape(DESCRIPTIONS[slug],quote=True)+'"><meta property="og:url" content="'+url+'"><meta name="twitter:card" content="summary"><link rel="icon" href="/assets/favicon.png"><link rel="stylesheet" href="/assets/site.css"><style>.guide-copy{max-width:78ch;margin-inline:auto;overflow-wrap:anywhere}.guide-copy h2{margin-top:2rem}.guide-table{max-width:100%;overflow-x:auto;margin-block:1.5rem}.guide-table table{width:100%;border-collapse:collapse}.guide-table th,.guide-table td{padding:.75rem;border:1px solid #d9d7e8;text-align:left;vertical-align:top}.guide-copy li{margin-block:.6rem}</style>'
        content='<section class="page-hero shell"><p class="eyebrow">SHIYE GUIDES</p><h1>'+escape(title)+'</h1></section><article class="shell small-section guide-copy">'+markdown(draft)+'<p class="hint">Examples are fictional and do not describe your browsing history. No screenshot of an unreleased interface is used.</p></article>'
        page='<!doctype html><html lang="en"><head>'+head+'</head><body class="international-page">'+header+'<main id="main">'+content+'</main>'+footer+'</body></html>'
        path=args.output/'en/guides'/slug/'index.html';assert not path.exists();path.parent.mkdir(parents=True);path.write_text(page)
    home=args.output/'en/index.html';text=home.read_text();assert text.count('</main>')==1 and 'id="reading-guides"' not in text
    block='<section class="shell small-section" id="reading-guides"><h2>Guides</h2><ul>'+''.join('<li><a href="/en/guides/'+s+'/">'+escape(titles[s])+'</a></li>' for s in SLUGS)+'</ul></section>'
    home.write_text(text.replace('</main>',block+'</main>'))
    sitemap=args.output/'sitemap.xml';text=sitemap.read_text();assert text.count('</urlset>')==1
    sitemap.write_text(text.replace('</urlset>',''.join('<url><loc>https://shiye.app/en/guides/'+s+'/</loc></url>' for s in SLUGS)+'</urlset>'))
    urls=[e.text for e in ET.fromstring(sitemap.read_text()).iter('{http://www.sitemaps.org/schemas/sitemap/0.9}loc')];assert len(urls)==len(set(urls))==16
    added={f'en/guides/{s}/index.html' for s in SLUGS}
    for member in added:
        page=(args.output/member).read_text();links=Links();links.feed(page)
        assert all('/en/guides/'+s+'/' in links.hrefs for s in SLUGS if s not in member)
        assert STORE in links.hrefs and '<script' not in page and '<img' not in page and 'hreflang="zh' not in page
        assert 'fictional' in page and '20 November 2026' in page
    after={str(p.relative_to(args.output)):digest(p.read_bytes()) for p in args.output.rglob('*') if p.is_file() and p.name!='deploy-manifest.json'}
    assert set(after)-set(before)==added
    assert {n for n in before if before[n]!=after[n]}=={'en/index.html','sitemap.xml'}
    (args.output/'deploy-manifest.json').write_text(json.dumps(after,indent=2,sort_keys=True)+'\n')
    pack(args.output,args.package)
    print(json.dumps({'manifest_members':len(after),'new':sorted(added),'changed':['en/index.html','sitemap.xml'],'sitemap_count':16,'screenshots_used':False,'package':str(args.package),'sha256':digest(args.package.read_bytes()),'bytes':args.package.stat().st_size}))


if __name__=='__main__':main()
