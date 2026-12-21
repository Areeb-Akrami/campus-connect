export function tutorContext(input: unknown, question: string) {
  const history: { question: string; answer: string }[] = [];
  if (Array.isArray(input)) {
    for (const turn of input.slice(-8)) {
      if (typeof turn?.question !== 'string' || typeof turn.answer !== 'string') continue;
      history.push({ question: turn.question.slice(0, 400), answer: turn.answer.slice(0, 1000) });
    }
  }

  // Carry the topic through successive short follow-ups without changing the actual question.
  const refersBack = (q: string) =>
    !/\bpage\s*\d+/i.test(q) &&
    (/\b(it|its|that|this|those|these|they|them|their|again|simpler|simplify|more simply|elaborate)\b/i.test(q) ||
      /^(why|how|tell me more|go on|continue|(?:give me |show me )?(?:an? |another )?(?:real.world |worked )?examples?)[?.! ]*$/i.test(q));
  const topic = refersBack(question) && history.slice().reverse().find(turn => !refersBack(turn.question) && !isConversationalQuery(turn.question));
  return { history, searchQuery: topic ? `${topic.question} ${question}` : question };
}

// Ordinary conversation doesn't need OCR, figure extraction or a textbook lookup.
export function needsTextbook(query: string) {
  return /\b(?:pages?|text\s?book|pdf|chapter|syllabus|passage|module|diagram|figure|flowchart|vtu|marks?|question paper|my notes|this book|the book|the document|this section|this paragraph|this table|the graph|this graph|draw a graph|sketch)\b|\bp\.\s*\d+|\bpage\d+/i.test(query);
}

// Match the entire utterance so "Hi, explain indexing" still reaches the textbook.
function casualReply(query: string): string | undefined {
  const q = query.toLowerCase().replace(/[’']/g, '').replace(/[!?.,;:~—–-]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const greeting = /^(?:hi+|hello+|hey+|hiya|howdy|hola|greetings|namaste|good (?:morning|afternoon|evening|day)|yo|sup|wassup|whats up)\b/;
  const addressed = /^(?:there|bro|sir|maam|madam|miss|teacher|tutor|buddy|ai|bot|campusconnect|team|friend)\b/;
  const rest = q.replace(greeting, '').trim().replace(addressed, '').trim()
    .replace(/ (?:bro|sir|maam|madam|teacher|buddy|friend|ai)$/, '');
  if (!rest && greeting.test(q)) return "Hi! What would you like to work on today?";
  if (/^how (?:(?:are|r) (?:you|u|ya)(?: doing)?|is it going|do you do|goes it)(?: today)?$|^hows it going(?: today)?$/.test(rest))
    return "I'm doing well, thanks for asking! How are you?";
  if (/^(?:can you hear me|are you there|is this working)$/.test(rest))
    return "I'm here! I got your question. Go ahead.";
  if (/^(?:im |i am )?(?:fine|good|doing well|doing great)(?: thanks| thank you)?$/.test(rest))
    return "Glad to hear it! What would you like to study?";
  if (/^(?:thanks|thank you|thank u|thx|ty)(?: so much| a lot)?$/.test(rest))
    return "You're welcome!";
  if (/^(?:great|awesome|cool|ok|okay|k|nice|perfect|got it|understood|good job|well done)$/.test(rest))
    return "Great. What would you like to cover next?";
  if (/^(?:who (?:are you|made you|created you)|what is your name|whats your name|what can you do|what do you do|tell me about yourself|how can you help(?: me)?|how to use(?: this)?|help(?: me)?|what is this app|are you (?:an? ai|real|a bot))$/.test(rest))
    return "I'm your Campus Connect AI tutor. I can explain a topic, walk through a page, or help you practice for an exam. Where should we start?";
  if (/^(?:bye|goodbye|cya|see you|good night|exit|quit|see ya)$/.test(rest))
    return "Bye! See you next time.";
}

export function isConversationalQuery(query: string): boolean {
  return casualReply(query) !== undefined;
}

export interface ConversationalResponseParams {
  query: string;
  docTitle: string;
  currentPage?: number;
  chapter?: string;
}

export function generateConversationalResponse({ query }: ConversationalResponseParams) {
  return { text: casualReply(query) ?? "What would you like to study?", followUps: [] as string[] };
}
