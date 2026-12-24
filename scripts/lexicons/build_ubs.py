#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build a translated UBS lexicon (same layout as the English repo: <lex>/v0/content/<n>.json, unnumbered.json,
index.json if the English has one) from the English repo and the translate_ubs.py output.

For an entry with senses: each sense's definition, glosses and comments come from the translation, domains and
subdomains are replaced by their translated names (--domains), ugl notes are translated, uhl notes stay English.
`brief` and `long` are rebuilt from the translated senses with the English rules:
  long  = "(a) <definition or glosses>; (b) ..."
  brief = uhl: the first gloss (after " > " / " = ") of the senses that make up the English brief;
          ugl: the glosses of the first sense; or the translated brief where the English brief can't be traced.
Entries without senses (uhl: Strong's, ugl: Dodson) come from the previous translated version (--old, with
--old-en, the English it was made from): used when the English text is the same once the old HTML tags are removed
(<br/> -> two spaces, other tags dropped); --hand gives {n: {"brief": ..., "long": ...}} for the rest, and {"u<i>": {"notes": [...]}} for the notes of
ugl unnumbered entries that have no senses (translate_ubs.py doesn't send those).
`long` may not contain "<" or "&" (apps show it as HTML).

Usage: build_ubs.py --lex uhl --src <English repo> --tr <translate_ubs out dir> --domains <domains-xx.json>
           --old <old xx content dir> --old-en <old en content dir> [--hand hand.json] --out <dir>
       build_ubs.py --lex uhl --src <English repo> --selftest     (rebuild the English from itself; must be identical)
"""
import argparse, copy, json, os, re, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import translate_ubs as U  # noqa: E402


def label(i):
    return chr(97 + i % 26) * (i // 26 + 1)


def make_long(senses):
    if len(senses) == 1:  # one sense: no "(a)"
        s = senses[0]
        return s['definition'] if s.get('definition') else ', '.join(s.get('glosses', []))
    return '; '.join(f'({label(i)}) ' + (s['definition'] if s.get('definition') else ', '.join(s.get('glosses', [])))
                     for i, s in enumerate(senses))


def make_brief(en, senses, lex, tr_brief=None):
    if tr_brief is not None:
        return tr_brief
    if lex == 'ugl':
        return ', '.join(senses[0]['glosses'])
    idx = U.brief_senses(en['brief'], en['senses'])
    return ', '.join(re.split(' [>=] ', senses[i]['glosses'][0])[-1] for i in idx)


def build_entry(en, tr, lex, domains):
    """en: English entry with senses; tr: {"senses": [...], "notes"?, "brief"?} or None for the English itself"""
    e = copy.deepcopy(en)
    if tr is not None:
        assert len(tr['senses']) == len(e['senses'])
        for s, t in zip(e['senses'], tr['senses']):
            for f in ('definition', 'glosses', 'comments'):
                if f in t and f in s:
                    s[f] = t[f]
            for f in ('domains', 'subdomains'):
                if f in s:
                    s[f] = [domains[x] for x in s[f]]
        if lex == 'ugl' and e.get('notes'):
            assert len(tr['notes']) == len(e['notes'])
            for n, t in zip(e['notes'], tr['notes']):
                n['text'] = t
    if U.brief_traced(en, lex):
        e['brief'] = make_brief(en, e['senses'], lex)
    else:  # the translated brief, sent to the model because it can't be rebuilt (the English one in the self-test)
        e['brief'] = tr['brief'] if tr is not None else en['brief']
    e['long'] = make_long(e['senses'])
    return e


def plain(s):
    return re.sub(r'<[^>]+>', '', s.replace('<br/>', '  '))


def nw(s):
    return re.sub(r'\s+', ' ', s).strip()


def senseless(n, en, args, report):
    """translated brief/long for an entry without senses"""
    out = {k: v for k, v in en.items()}
    hand = args.hand_data.get(n)
    po, pe = os.path.join(args.old, f'{n}.json'), os.path.join(args.old_en, f'{n}.json')
    if os.path.exists(po) and os.path.exists(pe):
        o, oe = json.load(open(po, encoding='utf-8')), json.load(open(pe, encoding='utf-8'))
        long_same = nw(plain(oe.get('long', ''))) == nw(en.get('long', ''))
        brief_same = oe.get('brief') == en.get('brief')
        if long_same:
            tail = re.search(r'\s*$', en['long'])[0]  # the new English ends with "  " where the old had a last <br/>
            out['long'] = plain(o['long']).rstrip() + tail
        if brief_same:
            out['brief'] = o['brief']
    else:
        long_same = brief_same = False
    if hand:
        out.update(hand)
    if not (long_same or (hand and 'long' in hand)) or not (brief_same or (hand and 'brief' in hand)):
        report['senseless_english'].append(n)
    else:
        report['senseless_done'] += 1
    return out


def write_manifest(args):
    """The English manifest.yaml with language, title, description, version, dates and source changed:
    the source is the English lexicon at the version that was translated."""
    t = open(os.path.join(args.src, 'manifest.yaml'), encoding='utf-8').read()
    en_version = re.search(r"^  version: '([^']*)'", t, re.M)[1]
    q = lambda v: "'" + v.replace("'", "''") + "'"
    sub = lambda pat, val, t: re.sub(pat, lambda m: m[1] + q(val), t, count=1, flags=re.M)
    t = sub(r"^(    identifier: )'en'", args.lang, t)
    t = sub(r"^(    title: )'English'", args.lang_title, t)
    t = sub(r"^(  title: ).*$", args.title, t)
    t = sub(r"^(  description: ).*$", args.description, t)
    t = sub(r"^(  version: ).*$", args.version, t)
    t = sub(r"^(  issued: ).*$", args.date, t)
    t = sub(r"^(  modified: ).*$", args.date, t)
    t = re.sub(r"(  source:\n(?:.*\n)*?\s+language: )'en'(\n\s+version: )'[^']*'",
               lambda m: m[1] + "'en'" + m[2] + q(en_version), t, count=1)
    t = re.sub(r"(projects:\s*\n\s*-\s*\n(?:\s+\w+: .*\n)*?\s+title: ).*", lambda m: m[1] + q(args.title), t, count=1)
    with open(os.path.join(args.out, 'manifest.yaml'), 'w', encoding='utf-8') as f:
        f.write(t)
    return en_version


def load_tr(args, key):
    p = os.path.join(args.tr, f'{key}.json')
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else None


def build(args):
    v0 = os.path.join(args.src, args.lex, 'v0')
    domains = json.load(open(args.domains, encoding='utf-8')) if args.domains else {}
    report = {'entries': 0, 'missing_translation': [], 'senseless_done': 0, 'senseless_english': [], 'bad_long': []}
    out_content = os.path.join(args.out, args.lex, 'v0', 'content')
    os.makedirs(out_content, exist_ok=True)

    def one(key, en):
        if 'senses' not in en:
            return en
        tr = None if args.selftest else load_tr(args, key)
        if not args.selftest and tr is None:
            report['missing_translation'].append(key)
            return en
        e = build_entry(en, tr, args.lex, domains)
        if '<' in e['long'] or '&' in e['long'] or not e['brief'].strip() or not e['long'].strip():
            report['bad_long'].append(key)
        return e

    def full(key, d):
        if 'senses' in d:
            e = one(key, d)
        elif args.selftest:
            e = d
        elif key.startswith('u'):  # no senses, no brief/long: only notes may need translating (--hand {"u32": {"notes": [...]}})
            e = copy.deepcopy(d)
            h = args.hand_data.get(key, {})
            if 'notes' in h:
                assert len(h['notes']) == len(e['notes'])
                for n, t in zip(e['notes'], h['notes']):
                    n['text'] = t
            elif e.get('notes') and args.lex == 'ugl':
                report['missing_translation'].append(key + ' notes')
        else:
            e = senseless(key, d, args, report)
        if d.get('otherEntries'):
            e['otherEntries'] = [one(f'{key}~{k}', o) for k, o in enumerate(d['otherEntries'])]
        report['entries'] += 1
        return e

    content = os.path.join(v0, 'content')
    for f in sorted(os.listdir(content)):
        if not f.endswith('.json'):
            continue
        d = json.load(open(os.path.join(content, f), encoding='utf-8'))
        e = full(f[:-5], d)
        txt = json.dumps(e, ensure_ascii=False, indent=2)
        if args.selftest:
            if json.dumps(e, sort_keys=True) != json.dumps(d, sort_keys=True):
                report.setdefault('selftest_diff', []).append(f)
            continue
        with open(os.path.join(out_content, f), 'w', encoding='utf-8') as fh:
            fh.write(txt + '\n')
    un = os.path.join(v0, 'unnumbered.json')
    if os.path.exists(un):
        lst = json.load(open(un, encoding='utf-8'))
        built = [full(f'u{i}', d) for i, d in enumerate(lst)]
        if args.selftest:
            if json.dumps(built, sort_keys=True) != json.dumps(lst, sort_keys=True):
                report.setdefault('selftest_diff', []).append('unnumbered.json')
        else:
            with open(os.path.join(args.out, args.lex, 'v0', 'unnumbered.json'), 'w', encoding='utf-8') as fh:
                fh.write(json.dumps(built, ensure_ascii=False, indent=2) + '\n')
    if not args.selftest and os.path.exists(os.path.join(v0, 'index.json')):
        with open(os.path.join(v0, 'index.json'), encoding='utf-8') as a, \
                open(os.path.join(args.out, args.lex, 'v0', 'index.json'), 'w', encoding='utf-8') as b:
            b.write(a.read())
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lex', required=True, choices=['uhl', 'ugl'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--tr')
    ap.add_argument('--domains')
    ap.add_argument('--old')
    ap.add_argument('--old-en')
    ap.add_argument('--hand')
    ap.add_argument('--out', default='')
    ap.add_argument('--selftest', action='store_true')
    for a in ('--lang', '--lang-title', '--title', '--description', '--version', '--date'):  # manifest.yaml (all needed)
        ap.add_argument(a)
    args = ap.parse_args()
    args.hand_data = json.load(open(args.hand, encoding='utf-8')) if args.hand else {}
    r = build(args)
    if args.selftest:
        print('selftest:', r['entries'], 'entries; differences:', r.get('selftest_diff', [])[:20], len(r.get('selftest_diff', [])))
        return
    if args.lang:
        r['manifest_source_en_version'] = write_manifest(args)
        shutil.copy(os.path.join(args.src, 'LICENSE'), args.out)
    print(json.dumps({k: (v if not isinstance(v, list) else (len(v), v[:20])) for k, v in r.items()}, ensure_ascii=False))


if __name__ == '__main__':
    main()
