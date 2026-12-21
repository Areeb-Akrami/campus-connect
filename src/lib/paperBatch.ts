import type { ChatMessage } from '../types/campus';

export function wantsAllAnswers(prompt:string) {
  const text = prompt.toLowerCase().replace(/[^\w]+/g,' ').trim();
  if (/\b(?:except|only|skip|not|don t|module \d+|page \d+|unit \d+|chapter \d+|q\s*\d+)\b/.test(text)) return false;
  if (!/\b(?:ans(?:wers?)?|solve|do|attempt|solutions?|respond|explain)\b/.test(text)) return false;
  return /\b(?:all|every|each)(?: the| these| of the| of these| my| given| repeated| vtu)* (?:ans(?:wers?)?|questions?|ques|qs|qns|solutions?|problems?)\b/.test(text)
    || /\b(?:ans(?:wer)?|solve|do|attempt) (?:them )?(?:all|everything|(?:the )?(?:whole|entire|full) (?:paper|pdf))\b/.test(text);
}

type Reply = Pick<ChatMessage,'text'|'aiSource'|'modelUsed'> & {questionId:string; error?:string};

// A response can split a line (or a UTF-8 character) across network chunks.
export async function* readPaperAnswers(response:Response) {
  if (!response.ok || !response.body) throw new Error('Could not read this paper. Check the file and retry.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      const lines = (pending + value).split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        const reply:Reply = JSON.parse(line);
        if (reply.error || reply.aiSource === 'local_engine' || !reply.text?.trim())
          throw new Error(reply.error || 'AI unavailable. Wait a moment, then resume.');
        yield reply;
      }
    }
    if (pending.trim()) throw new Error('Response interrupted. Resume to retry.');
  } finally {
    await reader.cancel().catch(()=>{});
  }
}
