type OnFinal = (utterance: string) => void;
type OnListening = (on: boolean) => void;

let rec: any = null;
let restartTimer: any = null;

export function startLocalRecognizer(onFinal: OnFinal, onListening?: OnListening) {
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SR) {
    console.warn("Web Speech API not available in this browser. Live captions will be disabled.");
    onListening && onListening(false);
    return;
  }
  stopLocalRecognizer();

  rec = new SR();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-IN';

  rec.onstart = () => onListening && onListening(true);
  rec.onend = () => { onListening && onListening(false); scheduleRestart(); };
  rec.onerror = () => { onListening && onListening(false); scheduleRestart(); };

  rec.onresult = (evt: any) => {
    for (let i = evt.resultIndex; i < evt.results.length; i++) {
      const r = evt.results[i];
      if (r.isFinal) {
        const finalText = r[0].transcript;
        if (finalText.trim().length > 0) onFinal(finalText);
      }
    }
  };

  rec.start();
}

function scheduleRestart() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    try { rec && rec.start && rec.start(); } catch {}
  }, 800);
}

export function stopLocalRecognizer() {
  clearTimeout(restartTimer);
  if (rec) { try { rec.stop(); } catch {} }
  rec = null;
}