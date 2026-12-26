#!/usr/bin/env python3
"""Translate the UBS-based English lexicons into a gateway language:
Hebrew https://git.door43.org/unfoldingWord/en_uhl (v0.2+, --lex uhl) and Greek https://git.door43.org/unfoldingWord/en_ugl
(v0.5+, --lex ugl).

The UBS entries have structured senses; `long` is the sense definitions joined as "(a) ...; (b) ..." and `brief` is made
from the glosses (uhl: the first gloss of up to three senses; ugl: the glosses of the first sense). So the model translates
only each sense's definition, glosses and comments (and, for ugl, the entry's notes), and `brief` and `long` are rebuilt
from them afterwards. Entries whose `brief` can't be traced to the senses also send `brief`.

Each request is a JSON object {key: {"lemma", "pos", "senses": [{"definition", "glosses", "comments"}], "notes"?, "brief"?}};
key is the Strong's number, or "<n>~<k>" for the k-th entry in its otherEntries. One <key>.json per entry in --out.
An entry larger than --part-chars is sent in parts ("<key>@0", "<key>@1", ...: runs of senses, and the notes on their own
if they are long), kept in <out>/../parts/ and joined into <key>.json when all are done.
Resumable. Entries without senses (uhl: Strong's, ugl: Dodson) are not done here. Entries in unnumbered.json have keys "u<i>".

Usage: LEX_BASE=http://host:1234/v1/chat/completions translate_ubs.py --lex uhl|ugl --src <repo> --out <dir> --lang ru
           [--ids 430,7307] [--limit N] [--chars 2500] [--workers 4] [--model hy-mt3-30b-a3b] [--think]
       translate_ubs.py --lex uhl|ugl --src <repo> --domains <file.json> --lang ru      (the semantic domain names, once)
"""
import argparse, json, os, re, sys, time, threading, unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import translate_lexicon as T  # noqa: E402

if os.environ.get('LEX_BASE'):
    T.BASE = os.environ['LEX_BASE']

HEB = r'[\u0590-\u05FF\uFB1D-\uFB4F]+'
GRK = r'[\u0370-\u03FF\u1F00-\u1FFF]+'

LEXES = {
    'uhl': dict(dictionary='Biblical Hebrew and Aramaic (the UBS Dictionary of Biblical Hebrew)', word='Hebrew',
                words='Hebrew and Aramaic', script=HEB, domain_of='Biblical Hebrew',
                fields='{{"lemma": Hebrew word, "pos": parts of speech, "senses": [{{"definition": ..., "glosses": [...], '
                       '"comments": [...]}}, ...], "brief": ...}}. "lemma" and "pos" are context only; "comments" and "brief" '
                       'are present only in some entries.',
                output='{{"senses": [...], "brief": ...}} with the same number of senses in the same order, each sense with the '
                       'same fields, the same number of glosses and comments, translated into {short}. Include "brief" only '
                       'if the input has it.'),
    'ugl': dict(dictionary='the Greek New Testament (the UBS Dictionary of the Greek New Testament, based on Louw and Nida)',
                word='Greek', words='Greek', script=GRK, domain_of='the Greek New Testament',
                fields='{{"lemma": Greek word, "pos": parts of speech, "senses": [{{"definition": ..., "glosses": [...], '
                       '"comments": "..."}}, ...], "notes": [...], "brief": ...}}. "lemma" and "pos" are context only; '
                       '"comments", "notes" and "brief" are present only in some entries, and an entry may hold only some of '
                       'its senses, or only its notes.',
                output='{{"senses": [...], "notes": [...], "brief": ...}} with the same number of senses in the same order, '
                       'each sense with the same fields and the same number of glosses, and the same number of notes, '
                       'translated into {short}. Include "notes" and "brief" only if the input has them.'),
}

# per-language wording
UBS_LANGS = {
    'ru': dict(
        name='Russian (ru)', short='Russian', bible='Russian Synodal Bible',
        names='Jerusalem -> Иерусалим, Moses -> Моисей, Joppa -> Иоппия, Canaan -> Ханаан',
        books='Job 41:16 -> Иов 41:16, Gen 1:2 -> Быт 1:2, 1 Sam 16:14 -> 1 Цар 16:14, Ps 23:1 -> Пс 23:1; keep the '
              'chapter and verse numbers exactly as they are',
        phrases_uhl='"plural with plural meaning" -> "множественное число со значением множественного числа", '
                    '"action by which" -> "действие, посредством которого", "causative action by which" -> "каузативное действие, '
                    'посредством которого", "state in which" -> "состояние, при котором", "process by which" -> "процесс, '
                    'посредством которого", "causative process by which" -> "каузативный процесс, посредством которого", '
                    '"literally: ...; hence: ..." -> "буквально: ...; отсюда: ...", "descendant of" -> "потомок", '
                    '"inhabitant of" -> "житель", "location" -> "местность", "humans" -> "люди", "deities" -> "божества"',
        phrases_ugl='"pertaining to" -> "относящийся к", "to cause someone to" -> "заставлять кого-либо", "a marker of" -> '
                    '"маркер", "(an idiom, literally: ...)" -> "(идиома, букв.: ...)", "(a figurative extension of meaning of '
                    'X)" -> "(переносное значение X)", "(derivative of X)" -> "(производное от X)", "the state of" -> '
                    '"состояние", "a person who" -> "человек, который", "NT" -> "НЗ", "OT" -> "ВЗ"',
        books_ugl='1 Corinthians 8:4 -> 1 Кор 8:4, Galatians 4:8 -> Гал 4:8, John 1:1 -> Ин 1:1, Psalm 97:9 -> Пс 97:9; '
                  'keep the chapter and verse numbers exactly as they are',
        glosses='verbs ("to pass", "to cause to pass") -> the infinitive ("проходить", "заставлять проходить"); '
                'nouns in the nominative singular unless the English is plural; start with a lowercase letter except '
                'proper names and "God"/"Spirit" when capitalized in the English ("Бог", "Дух")',
        extra='- Do not add "я" or any other pronoun to glosses.',
        extra_ugl='- Do not add "я" or any other pronoun to glosses.\n'
                  '- English words in quotation marks (‘to set foot upon’, ‘my God’) are meanings or sample renderings: '
                  'translate them into Russian and keep the ‘ ’ marks.\n'
                  '- Keep letters in brackets after Greek words ([a], [b]) and numbers in parentheses ((1), (2)) as they are. '
                  'Keep titles of reference works and Bible versions (BDAG, RSV) and the names of languages written in '
                  'Latin letters only if Russian has no usual form.\n'
                  '- Keep line breaks (\\n) where the English has them.',
        domain_style='in the plural or as a category heading as the English has it, starting with a capital letter',
    ),
    # names and book names follow the Indian Revised Version (IRV), which tC's Hindi GLT (hglt) uses
    'hi': dict(
        name='Hindi (hi)', short='Hindi', bible='Hindi Bible (Indian Revised Version, IRV)',
        names='Jerusalem -> यरूशलेम, Moses -> मूसा, Joppa -> याफा, Canaan -> कनान',
        books='Job 41:16 -> अय्यूब 41:16, Gen 1:2 -> उत्पत्ति 1:2, 1 Sam 16:14 -> 1 शमूएल 16:14, Ps 23:1 -> भजन संहिता 23:1; '
              'keep the chapter and verse numbers exactly as they are',
        phrases_uhl='"plural with plural meaning" -> "बहुवचन, बहुवचन अर्थ में", "action by which" -> "वह क्रिया जिसके द्वारा", '
                    '"causative action by which" -> "वह प्रेरणार्थक क्रिया जिसके द्वारा", "state in which" -> "वह अवस्था जिसमें", '
                    '"process by which" -> "वह प्रक्रिया जिसके द्वारा", "causative process by which" -> "वह प्रेरणार्थक प्रक्रिया '
                    'जिसके द्वारा", "literally: ...; hence: ..." -> "शाब्दिक: ...; अतः: ...", "descendant of Esau" -> "एसाव का वंशज", '
                    '"inhabitant of Gilead" -> "गिलाद का निवासी", "a reference to the speaker" -> "वक्ता का संकेत", "location" -> "स्थान", '
                    '"humans" -> "मनुष्य", "deities" -> "देवता"',
        phrases_ugl='"pertaining to the body" -> "शरीर से संबंधित", "to cause someone to" -> "किसी से ... करवाना", "a marker of emphasis" -> '
                    '"ज़ोर का सूचक", "(an idiom, literally: ...)" -> "(मुहावरा, शाब्दिक: ...)", "(a figurative extension of meaning '
                    'of ἄγω)" -> "(ἄγω के अर्थ का लाक्षणिक विस्तार)", "(derivative of λόγος)" -> "(λόγος से व्युत्पन्न)", "the state of '
                    'being poor" -> "निर्धन होने की अवस्था", "a person who" -> "वह व्यक्ति जो", "NT" -> "नया नियम", "OT" -> "पुराना नियम"',
        books_ugl='1 Corinthians 8:4 -> 1 कुरिन्थियों 8:4, Galatians 4:8 -> गलातियों 4:8, John 1:1 -> यूहन्ना 1:1, Psalm 97:9 -> '
                  'भजन संहिता 97:9; keep the chapter and verse numbers exactly as they are',
        glosses='verbs ("to pass", "to cause to pass") -> the infinitive in -ना ("गुज़रना", "पार कराना"); nouns in the singular '
                'unless the English is plural; "God" -> "परमेश्वर", "Spirit" -> "आत्मा"',
        extra='- Write Hindi in Devanagari with Western digits (1, 2, 3); do not transliterate English words into Devanagari '
              'when Hindi has a word (e.g. "hook" -> "अंकुड़ा", not "हुक").',
        extra_ugl='- Write Hindi in Devanagari with Western digits (1, 2, 3); do not transliterate English words into Devanagari '
                  'when Hindi has a word (e.g. "hook" -> "अंकुड़ा", not "हुक").\n'
                  '- English words in quotation marks (‘to set foot upon’, ‘my God’) are meanings or sample renderings: '
                  'translate them into Hindi and keep the ‘ ’ marks.\n'
                  '- Keep letters in brackets after Greek words ([a], [b]) and numbers in parentheses ((1), (2)) as they are. '
                  'Keep titles of reference works and Bible versions (BDAG, RSV) and the names of languages written in '
                  'Latin letters only if Hindi has no usual form.\n'
                  '- Keep line breaks (\\n) where the English has them.',
        domain_style='as a short category heading, in the plural where the English is plural',
    ),
    # names follow the Smith & Van Dyck Bible, as in the earlier Arabic lexicons
    'ar': dict(
        name='Modern Standard Arabic (ar)', short='Arabic', bible='Arabic Bible (Smith & Van Dyck)',
        names='Jerusalem -> أورشليم, Moses -> موسى, Joppa -> يافا, Canaan -> كنعان',
        books='Job 41:16 -> أيوب 41:16, Gen 1:2 -> تكوين 1:2, 1 Sam 16:14 -> 1 صموئيل 16:14, Ps 23:1 -> مزمور 23:1; '
              'keep the chapter and verse numbers exactly as they are',
        phrases_uhl='"plural with plural meaning" -> "جمع بمعنى الجمع", "action by which" -> "الفعل الذي به", '
                    '"causative action by which" -> "الفعل السببي الذي به", "state in which" -> "الحالة التي فيها", '
                    '"process by which" -> "العملية التي بها", "causative process by which" -> "العملية السببية التي بها", '
                    '"literally: ...; hence: ..." -> "حرفيًا: ...؛ ومن ثمّ: ...", "descendant of Esau" -> "من نسل عيسو", '
                    '"inhabitant of Gilead" -> "من سكان جلعاد", "a reference to the speaker" -> "إشارة إلى المتكلم", '
                    '"location" -> "موضع", "humans" -> "البشر", "deities" -> "الآلهة"',
        phrases_ugl='"pertaining to the body" -> "متعلق بالجسد", "to cause someone to" -> "جعل شخصًا ...", "a marker of reason" -> '
                    '"علامة على السبب", "(an idiom, literally: ...)" -> "(تعبير اصطلاحي، حرفيًا: ...)", "(a figurative extension of meaning '
                    'of ἄγω)" -> "(امتداد مجازي لمعنى ἄγω)", "(derivative of λόγος)" -> "(مشتق من λόγος)", "the state of being poor" -> '
                    '"حالة الفقر", "a person who" -> "الشخص الذي", "NT" -> "العهد الجديد", "OT" -> "العهد القديم"',
        books_ugl='1 Corinthians 8:4 -> 1 كورنثوس 8:4, Galatians 4:8 -> غلاطية 4:8, John 1:1 -> يوحنا 1:1, Psalm 97:9 -> '
                  'مزمور 97:9; keep the chapter and verse numbers exactly as they are',
        glosses='verbs ("to pass", "to cause to pass", "to love") -> the dictionary form, the past tense in the third person '
                'masculine singular ("عَبَرَ", "أَعْبَرَ", "أَحَبَّ"), never "أن تـ..." in the second person; nouns in the singular '
                'unless the English is plural; "God" -> "الله", "Spirit" -> "الروح". In definitions, "to ..." -> "أن يـ... '
                '(المرء)" in the third person ("to have love for someone" -> "أن يحبّ المرء شخصًا")',
        extra='- Write Western digits (1, 2, 3), not Arabic-Indic digits (١، ٢، ٣); add vowel marks only where a word would '
              'otherwise be ambiguous; do not transliterate English words into Arabic letters when Arabic has a word.',
        extra_ugl='- Write Western digits (1, 2, 3), not Arabic-Indic digits (١، ٢، ٣); add vowel marks only where a word would '
                  'otherwise be ambiguous; do not transliterate English words into Arabic letters when Arabic has a word.\n'
                  '- English words in quotation marks (‘to set foot upon’, ‘my God’) are meanings or sample renderings: '
                  'translate them into Arabic and keep the ‘ ’ marks.\n'
                  '- Keep letters in brackets after Greek words ([a], [b]) and numbers in parentheses ((1), (2)) as they are. '
                  'Keep titles of reference works and Bible versions (BDAG, RSV) and the names of languages written in '
                  'Latin letters only if Arabic has no usual form.\n'
                  '- Keep line breaks (\\n) where the English has them.',
        domain_style='as a short category heading, in the plural where the English is plural',
    ),
    # names follow the Old Persian Version (ترجمه قدیم), as in the earlier Persian lexicons
    'fa': dict(
        name='Persian / Farsi (fa)', short='Persian', bible='Persian Bible (Old Persian Version, ترجمه قدیم)',
        names='Jerusalem -> اورشلیم, Moses -> موسی, Joppa -> یافا, Canaan -> کنعان, Isaiah -> اشعیا',
        books='Job 41:16 -> ایوب 41:16, Gen 1:2 -> پیدایش 1:2, 1 Sam 16:14 -> 1 سموئیل 16:14, Ps 23:1 -> مزامیر 23:1; '
              'keep the chapter and verse numbers exactly as they are',
        phrases_uhl='"plural with plural meaning" -> "جمع با معنای جمع", "action by which" -> "عملی که به وسیلهٔ آن", '
                    '"causative action by which" -> "عمل سببی که به وسیلهٔ آن", "state in which" -> "حالتی که در آن", '
                    '"process by which" -> "فرایندی که به وسیلهٔ آن", "causative process by which" -> "فرایند سببی که به '
                    'وسیلهٔ آن", "literally: ...; hence: ..." -> "تحت‌اللفظی: ...؛ از این رو: ...", "descendant of Esau" -> '
                    '"از نسل عیسو", "inhabitant of Gilead" -> "ساکن جلعاد", "a reference to the speaker" -> "اشاره به گوینده", '
                    '"location" -> "مکان", "humans" -> "انسان‌ها", "deities" -> "خدایان"',
        phrases_ugl='"pertaining to the body" -> "مربوط به بدن", "to cause someone to" -> "کسی را به ... واداشتن", "a marker of '
                    'emphasis" -> "نشانهٔ تأکید", "(an idiom, literally: ...)" -> "(اصطلاح، تحت‌اللفظی: ...)", "(a figurative '
                    'extension of meaning of ἄγω)" -> "(گسترش مجازی معنای ἄγω)", "(derivative of λόγος)" -> "(مشتق از λόγος)", '
                    '"the state of being poor" -> "حالت فقیر بودن", "a person who" -> "کسی که", "NT" -> "عهد جدید", '
                    '"OT" -> "عهد عتیق"',
        books_ugl='1 Corinthians 8:4 -> 1 قرنتیان 8:4, Galatians 4:8 -> غلاطیان 4:8, John 1:1 -> یوحنا 1:1, Psalm 97:9 -> '
                  'مزامیر 97:9; keep the chapter and verse numbers exactly as they are',
        glosses='verbs ("to pass", "to cause to pass") -> the infinitive ("گذشتن", "عبور دادن"); nouns in the singular unless '
                'the English is plural; "God" -> "خدا", "Spirit" -> "روح"',
        extra='- Write Western digits (1, 2, 3), not Persian digits (۱، ۲، ۳); use the Persian letters ی and ک (not ي and ك) and '
              'the zero-width non-joiner where Persian spelling needs it (می‌شود, کتاب‌ها); do not transliterate English words '
              'into Persian letters when Persian has a word.',
        extra_ugl='- Write Western digits (1, 2, 3), not Persian digits (۱، ۲، ۳); use the Persian letters ی and ک (not ي and ك) and '
                  'the zero-width non-joiner where Persian spelling needs it (می‌شود, کتاب‌ها); do not transliterate English words '
                  'into Persian letters when Persian has a word.\n'
                  '- English words in quotation marks (‘to set foot upon’, ‘my God’) are meanings or sample renderings: '
                  'translate them into Persian and keep the ‘ ’ marks.\n'
                  '- Keep letters in brackets after Greek words ([a], [b]) and numbers in parentheses ((1), (2)) as they are. '
                  'Keep titles of reference works and Bible versions (BDAG, RSV) and the names of languages written in '
                  'Latin letters only if Persian has no usual form.\n'
                  '- Keep line breaks (\\n) where the English has them.',
        domain_style='as a short category heading, in the plural where the English is plural',
    ),
}

PROMPT = """You translate entries of a dictionary of {dictionary} from English into {name} for Bible translators.

Input: a JSON object mapping keys to {fields}
Output: ONLY a JSON object with exactly the same keys, each {output} No commentary, no code fences.

Rules:
- Translate faithfully and completely; keep the same meaning, order and level of detail. Do not add, drop, merge or explain anything.
- Write all of the text in {short}; do not leave English words untranslated.
- Keep {words} words exactly as they are, and keep punctuation such as parentheses, semicolons and colons.
- Each gloss is a short equivalent of one sense: {glosses}. Keep " > " (literal > actual meaning) and " = " inside a gloss, with the {short} on both sides. A gloss that is only "-" stays "-".
- Definitions use fixed phrases; translate them the same way every time: {phrases}.
- Proper names of people, places and peoples: use the spelling of the {bible} (e.g. {names}).
- Bible references inside the text: translate the book name to the usual {short} abbreviation (e.g. {books}).
- Inside JSON strings escape double quotes as \\" .
{extra}"""

DOMAIN_PROMPT = """You translate the names of semantic domains of a dictionary of {domain_of} from English into {name} for Bible translators.
Input: a JSON array of domain names. Output: ONLY a JSON object mapping each English name to its short {short} name, {domain_style}. Use the spelling of the {bible} for proper names. No commentary, no code fences."""

lock = threading.Lock()


def lang_values(lang, lex):
    v = dict(UBS_LANGS[lang])
    v['phrases'] = v[f'phrases_{lex}']
    v['books'] = v.get(f'books_{lex}', v['books'])
    v['extra'] = v.get(f'extra_{lex}', v['extra'])
    return v


def system_prompt(lang, lex='uhl'):
    v = {**LEXES[lex], **lang_values(lang, lex)}
    v['fields'] = v['fields'].format(**v).replace('{{', '{').replace('}}', '}')
    v['output'] = v['output'].format(**v)
    return PROMPT.format(**v)


def items(src, lex='uhl'):
    """(key, English entry) for every UBS entry and every entry in otherEntries"""
    content = os.path.join(src, lex, 'v0', 'content')
    for f in sorted(os.listdir(content), key=lambda x: int(re.sub(r'\D', '', x) or 0)):
        if not f.endswith('.json'):
            continue
        d = json.load(open(os.path.join(content, f)))
        n = f[:-5]
        if 'senses' in d:
            yield n, d
        for k, o in enumerate(d.get('otherEntries', [])):
            if 'senses' in o:
                yield f'{n}~{k}', o
    # entries without a Strong's number: <lex>/v0/unnumbered.json, a list; key "u<i>"
    un = os.path.join(src, lex, 'v0', 'unnumbered.json')
    if os.path.exists(un):
        for i, d in enumerate(json.load(open(un))):
            if 'senses' in d:
                yield f'u{i}', d
            for k, o in enumerate(d.get('otherEntries', [])):
                if 'senses' in o:
                    yield f'u{i}~{k}', o


def brief_senses(brief, senses):
    """uhl: indexes of the senses whose first gloss (after " > " or " = ") make up brief, or None"""
    cands = [(i, re.split(' [>=] ', s['glosses'][0])[-1]) for i, s in enumerate(senses) if s.get('glosses')]
    out, p = [], 0
    while p < len(brief):
        best = None
        for i, g in cands:
            if brief.startswith(g, p) and (p + len(g) == len(brief) or brief.startswith(', ', p + len(g))):
                if best is None or len(g) > len(best[1]):
                    best = (i, g)
        if not best:
            return None
        out.append(best[0])
        p += len(best[1]) + 2
    return out


def brief_traced(d, lex):
    if lex == 'ugl':
        return bool(d['senses'][0].get('glosses')) and d['brief'] == ', '.join(d['senses'][0]['glosses'])
    return brief_senses(d['brief'], d['senses']) is not None


def request_entry(d, lex='uhl'):
    r = {'lemma': d.get('lemma', ''), 'pos': d.get('partOfSpeech', []), 'senses': []}
    for s in d['senses']:
        x = {}
        if 'definition' in s:
            x['definition'] = s['definition']
        if 'glosses' in s or lex == 'uhl':
            x['glosses'] = s['glosses']
        if s.get('comments'):
            x['comments'] = s['comments']
        r['senses'].append(x)
    if lex == 'ugl' and d.get('notes'):
        r['notes'] = [n['text'] for n in d['notes']]
    if not brief_traced(d, lex):
        r['brief'] = d['brief']
    return r


def size(r):
    return len(json.dumps(r['senses'], ensure_ascii=False)) + len(r.get('brief', '')) + \
        len(json.dumps(r.get('notes', []), ensure_ascii=False))


def split(key, r, limit):
    """[(part key, part request)]: the entry itself if it fits in limit, else runs of senses (the first with brief), and
    the notes on their own if they don't fit in the last run"""
    if size(r) <= limit:
        return [(key, r)]
    head = {'lemma': r['lemma'], 'pos': r['pos']}
    parts, cur = [], []
    for s in r['senses']:
        if cur and size({'senses': cur + [s]}) > limit * 2 // 3:
            parts.append(cur)
            cur = []
        cur.append(s)
    parts.append(cur)
    reqs = [{**head, 'senses': p} for p in parts]
    if 'brief' in r:
        reqs[0]['brief'] = r['brief']
    if 'notes' in r:
        if size({**reqs[-1], 'notes': r['notes']}) <= limit:
            reqs[-1]['notes'] = r['notes']
        else:
            reqs.append({**head, 'senses': [], 'notes': r['notes']})
    return [(f'{key}@{i}', p) for i, p in enumerate(reqs)]


def texts(s):
    """(name, text) for every translatable string in a sense"""
    for k in ('definition', 'glosses', 'comments'):
        if isinstance(s.get(k), str):
            yield k, s[k]
        elif isinstance(s.get(k), list):
            for j, x in enumerate(s[k]):
                yield f'{k}{j}', x


def same_shape(a, b):
    if isinstance(a, str):
        return isinstance(b, str) and b.strip() != ''
    return isinstance(b, list) and len(b) == len(a) and all(isinstance(x, str) and x.strip() for x in b)


def validate(src, out, script=HEB):
    """problems with one translated entry; structural problems start with '!' (the entry is never kept), important
    content problems with '?'"""
    if not isinstance(out, dict) or not isinstance(out.get('senses'), list):
        return ['!missing senses']
    if len(out['senses']) != len(src['senses']):
        return [f'!{len(out["senses"])} senses for {len(src["senses"])}']
    if 'brief' in src and not isinstance(out.get('brief'), str):  # an unasked-for brief is ignored
        return ['!brief missing']
    if 'notes' in src and not same_shape(src['notes'], out.get('notes')):
        return ['!notes count']
    pairs = []
    for n, (s, o) in enumerate(zip(src['senses'], out['senses'])):
        if not isinstance(o, dict):
            return [f'!sense {n} not an object']
        for k in s:
            if not same_shape(s[k], o.get(k)):
                return [f'!sense {n} {k} missing or count']
        pairs += [(f'sense {n} {k}', a, b) for (k, a), (_, b) in zip(texts(s), texts(o))]
    if 'brief' in src:
        pairs.append(('brief', src['brief'], out['brief']))
    pairs += [(f'note {j}', a, b) for j, (a, b) in enumerate(zip(src.get('notes', []), out.get('notes', [])))]
    probs = []
    for k, a, b in pairs:
        if sorted(re.findall(script, unicodedata.normalize('NFC', a))) != sorted(re.findall(script, unicodedata.normalize('NFC', b))):
            probs.append(f'?{k}: original-language words changed')
        if sorted(re.findall(r'\d+', a)) != sorted(re.findall(r'\d+', b)):
            probs.append(f'{k}: numbers differ')
        for sep in (' > ', ' = '):
            if a.count(sep) != b.count(sep):
                probs.append(f'{k}: "{sep.strip()}" count')
        latin = [w for w in re.findall(r'[A-Za-z]{2,}', b) if w not in a]
        if latin:
            probs.append(f'?{k}: Latin {latin[:3]}')
        if a == b and re.search(r'[a-z]{3}', a):  # copied unchanged: the check above can't see it (2026-12-24)
            probs.append(f'?{k}: untranslated')
        if len(a) > 40 and not (0.6 < len(b) / len(a) < 2.5):
            probs.append(f'{k}: length ratio {len(b) / len(a):.2f}')
    return probs


def ask(model, think, system, user, max_tokens):
    payload = {'model': model, 'temperature': 0.2, 'max_tokens': max_tokens, 'stream': False,
               'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}]}
    if not think:
        payload['reasoning_effort'] = 'none'
    t = time.time()
    resp = T.post(payload)
    msg = resp['choices'][0]['message']
    return T.extract_json(msg.get('content') or ''), time.time() - t, resp.get('usage', {})


def part_path(args, k):
    return os.path.join(args.parts if '@' in k else args.out, f'{k}.json')


def join_parts(args, key, part_keys):
    """write <key>.json from its parts once they are all done"""
    if os.path.exists(part_path(args, key)) or not all(os.path.exists(part_path(args, k)) for k in part_keys):
        return
    whole = {'senses': []}
    for k in part_keys:
        p = json.load(open(part_path(args, k)))
        whole['senses'] += p['senses']
        for f in ('brief', 'notes'):
            if f in p:
                whole[f] = p[f]
        if p.get('problems'):
            whole.setdefault('problems', []).extend(f'{k}: {x}' for x in p['problems'])
    with open(part_path(args, key), 'w') as f:
        json.dump(whole, f, ensure_ascii=False)


def process(args, keys, reqs, owners, log):
    # another run (e.g. on a second server, working from the other end with --ids) may have done some of these since
    # the work list was made: skip them
    keys = [k for k in keys if not os.path.exists(part_path(args, k))]
    if not keys:
        return
    batch = {k: reqs[k] for k in keys}
    script = LEXES[args.lex]['script']
    attempt = 0
    while attempt < 3:
        try:
            out, secs, usage = ask(args.model, args.think, system_prompt(args.lang, args.lex),
                                   json.dumps(batch, ensure_ascii=False), args.max_tokens)
        except Exception as e:  # noqa
            with lock:
                log.write(json.dumps({'ids': keys, 'attempt': attempt, 'error': repr(e)}) + '\n'); log.flush()
            if T.server_unavailable(e):
                T.wait_for_model(args.model)
            else:
                attempt += 1
            continue
        attempt += 1
        bad = {}
        for k in keys:
            o = out.get(k) if isinstance(out, dict) else None
            probs = validate(batch[k], o, script)
            if probs:
                bad[k] = probs
            # keep a clean entry, or on the last attempt one whose structure is right (problems recorded for the check)
            if not probs or attempt == 3 and not any(p.startswith('!') for p in probs):
                keep = {'senses': o['senses']}
                for f in ('brief', 'notes'):
                    if f in batch[k]:
                        keep[f] = o[f]
                if probs:
                    keep['problems'] = probs
                with open(part_path(args, k), 'w') as f:
                    json.dump(keep, f, ensure_ascii=False)
                if '@' in k:
                    join_parts(args, *owners[k])
        with lock:
            log.write(json.dumps({'ids': keys, 'attempt': attempt, 'secs': round(secs, 1), 'usage': usage, 'bad': bad},
                                 ensure_ascii=False) + '\n'); log.flush()
        keys = [k for k in keys if not os.path.exists(part_path(args, k))]
        if not keys:
            return
        batch = {k: batch[k] for k in keys}


def translate_domains(args):
    names = sorted({x for _, d in items(args.src, args.lex) for s in d['senses']
                    for x in s.get('domains', []) + s.get('subdomains', [])})
    have = json.load(open(args.domains)) if os.path.exists(args.domains) else {}
    todo = [n for n in names if n not in have]
    sysp = DOMAIN_PROMPT.format(**LEXES[args.lex], **UBS_LANGS[args.lang])
    for i in range(0, len(todo), 60):
        part = todo[i:i + 60]
        out, secs, _ = ask(args.model, args.think, sysp, json.dumps(part, ensure_ascii=False), args.max_tokens)
        have.update({k: v for k, v in out.items() if k in part and isinstance(v, str) and v.strip()})
        print(f'{len(have)}/{len(names)} domains, {secs:.0f}s', flush=True)
        json.dump(have, open(args.domains, 'w'), ensure_ascii=False, indent=1, sort_keys=True)
    missing = [n for n in names if n not in have]
    if missing:
        print(f'missing: {missing}; rerun', flush=True)
        sys.exit(1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True, help='en_uhl or en_ugl repo folder')
    ap.add_argument('--lex', default='uhl', choices=sorted(LEXES))
    ap.add_argument('--out')
    ap.add_argument('--domains', help='translate the domain names into this JSON file instead')
    ap.add_argument('--ids')
    ap.add_argument('--limit', type=int)
    ap.add_argument('--chars', type=int, default=2500, help='English characters per request (one entry may exceed it)')
    ap.add_argument('--part-chars', type=int, default=6000, help='entries larger than this are sent in parts')
    ap.add_argument('--max-entries', type=int, default=8)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--think', action='store_true')
    ap.add_argument('--max-tokens', type=int, default=16000)
    ap.add_argument('--model', default='hy-mt3-30b-a3b')
    ap.add_argument('--lang', default='ru', choices=sorted(UBS_LANGS))
    args = ap.parse_args()
    if args.domains:
        return translate_domains(args)
    args.parts = os.path.join(os.path.dirname(args.out.rstrip('/')), 'parts')
    os.makedirs(args.out, exist_ok=True)
    os.makedirs(args.parts, exist_ok=True)
    entries = {k: request_entry(d, args.lex) for k, d in items(args.src, args.lex)}
    keys = args.ids.split(',') if args.ids else list(entries)
    keys = [k for k in keys if not os.path.exists(part_path(args, k))]
    if args.limit:
        keys = keys[:args.limit]
    reqs, owners, todo = {}, {}, []
    for k in keys:
        parts = split(k, entries[k], args.part_chars)
        for pk, pr in parts:
            reqs[pk] = pr
            owners[pk] = (k, [p for p, _ in parts])
        join_parts(args, k, [p for p, _ in parts]) if len(parts) > 1 else None
        todo += [pk for pk, _ in parts if not os.path.exists(part_path(args, pk))]
    batches, cur, n = [], [], 0
    for k in todo:
        if cur and (n + size(reqs[k]) > args.chars or len(cur) >= args.max_entries):
            batches.append(cur)
            cur, n = [], 0
        cur.append(k)
        n += size(reqs[k])
    if cur:
        batches.append(cur)
    print(f'{len(keys)} entries ({len(todo)} requests parts) to do in {len(batches)} requests', flush=True)
    t0 = time.time()
    with open(os.path.join(os.path.dirname(args.out.rstrip('/')), 'translate_ubs.log'), 'a') as log, \
            ThreadPoolExecutor(args.workers) as ex:
        futs = [ex.submit(process, args, b, reqs, owners, log) for b in batches]
        for i, f in enumerate(as_completed(futs), 1):
            f.result()
            el = time.time() - t0
            print(f'{i}/{len(batches)} requests, {el:.0f}s elapsed, eta {el / i * (len(batches) - i) / 60:.0f} min', flush=True)
    missing = [k for k in keys if not os.path.exists(part_path(args, k))]
    if missing:
        print(f'{len(missing)} entries not translated, e.g. {missing[:10]}; rerun to retry them', flush=True)
        sys.exit(1)


if __name__ == '__main__':
    main()
