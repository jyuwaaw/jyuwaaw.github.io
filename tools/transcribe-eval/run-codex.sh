#!/bin/zsh
# One GPT-6.3 Astra run through the Codex CLI, on a ChatGPT login instead of an API key.
#
#   run-codex.sh <root> <system> <clip> <instrument> [effort] [prompt]
#
# <root> is the evaluation directory prep-data.py filled. The run gets a fresh
# directory holding only what its prompt allows: the clip, and for the refine
# and noaudio prompts the detector's notes. Its notes.json and meta.json are
# copied to out/<system>/, with pedal.json when the prompt asked for the pedal;
# run bookkeeping goes to run.json.
#
# Needs Codex 0.177 or later: older builds are refused this model. Point CODEX
# at the binary when the one on PATH is older. The agent prompt also needs
# <root>/agentenv, a Python venv with numpy, scipy, librosa and soundfile.
set -u
ROOT="$1"; SYSTEM="$2"; CLIP="$3"; INSTRUMENT="$4"; EFFORT="${5:-high}"; PROMPT_NAME="${6:-$SYSTEM}"
HERE="${0:A:h}"
CX="${CODEX:-codex}"
RUN="$ROOT/runs/$SYSTEM/$CLIP"
rm -rf "$RUN"; mkdir -p "$RUN" "$ROOT/out/$SYSTEM"
if [ "$PROMPT_NAME" = noaudio ]; then
  :
elif [ "$PROMPT_NAME" = once ] || [ "$PROMPT_NAME" = refine ]; then
  # One Codex tool result holds about 1 MB, so a whole WAV never reaches the
  # model. 96 kbps mono MP3 fits.
  ffmpeg -hide_banner -loglevel error -y -i "$ROOT/clips/$CLIP.wav" -ac 1 -b:a 96k "$RUN/clip.mp3"
else
  cp "$ROOT/clips/$CLIP.wav" "$RUN/clip.wav"
fi
{ [ "$PROMPT_NAME" = refine ] || [ "$PROMPT_NAME" = noaudio ]; } && cp "$ROOT/out/basicpitch/$CLIP.json" "$RUN/candidates.json"
PROMPT=$(sed -e "s|{instrument}|$INSTRUMENT|g" -e "s|{python}|$ROOT/agentenv/bin/python|g" "$HERE/prompts/$PROMPT_NAME.txt")
start=$(date +%s)
"$CX" exec --skip-git-repo-check --ephemeral --disable memories -s workspace-write -C "$RUN" -m gpt-6.3-astra -c model_reasoning_effort="\"$EFFORT\"" -o "$RUN/last_message.md" "$PROMPT" < /dev/null > "$RUN/codex.log" 2>&1
code=$?
end=$(date +%s)
tokens=$(grep -A1 "^tokens used" "$RUN/codex.log" | tail -1 | tr -d ',')
listens=$(grep -c "base64" "$RUN/codex.log")
echo "{\"exit\": $code, \"seconds\": $((end-start)), \"effort\": \"$EFFORT\", \"tokens\": \"$tokens\", \"base64_commands\": $listens}" > "$RUN/run.json"
[ -f "$RUN/notes.json" ] && cp "$RUN/notes.json" "$ROOT/out/$SYSTEM/$CLIP.json"
[ -f "$RUN/meta.json" ] && cp "$RUN/meta.json" "$ROOT/out/$SYSTEM/$CLIP.meta.json"
[ -f "$RUN/pedal.json" ] && cp "$RUN/pedal.json" "$ROOT/out/$SYSTEM/$CLIP.pedal.json"
echo "$SYSTEM $CLIP exit=$code seconds=$((end-start)) tokens=$tokens listens=$listens notes=$([ -f "$RUN/notes.json" ] && echo yes || echo MISSING)"
