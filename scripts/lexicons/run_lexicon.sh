#!/bin/bash
# Translate the Greek (ugl) and Hebrew (uhl) lexicons into one gateway language. See README.md.
# usage: scripts/lexicons/run_lexicon.sh <lang>      (es-419, ar, fa, hi, id, kn, ru)
# LEX_MODEL picks the LM Studio model (default qwen/qwen3.8-27b); LEX_ARGS adds options, e.g.
#   LEX_MODEL=qwen4-35b-a3b-mlx LEX_ARGS=--prefill scripts/lexicons/run_lexicon.sh hi
# Resumable: entries already translated are skipped, so rerun it after an interruption.
set -u
lang=${1:?usage: run_lexicon.sh <lang>}
dir=$(cd "$(dirname "$0")" && pwd)
work=${LEXICON_WORK:-$dir/../../temp/es-419_lexicons}
out=$work/out-$lang; [ "$lang" = es-419 ] && out=$work/out
opts="--model ${LEX_MODEL:-qwen/qwen3.8-27b} ${LEX_ARGS:-}"
for LEX in ugl uhl; do
  echo "== $lang $LEX $(date)"
  # a batch the model keeps answering with broken JSON is retried one entry at a time
  python3 "$dir/translate_lexicon.py" --lang "$lang" --src "$work/src/$LEX/content" --out "$out/$LEX/content" --batch 5 --workers 8 $opts ||
    python3 "$dir/translate_lexicon.py" --lang "$lang" --src "$work/src/$LEX/content" --out "$out/$LEX/content" --batch 1 --workers 8 $opts ||
    { echo "STOPPED at $lang $LEX"; exit 1; }
done
echo "ALL DONE $(date)"
