export interface TutorHistoryTurn {
  question: string;
  answer: string;
  citedPages?: number[];
}

export interface ResolvedTutorContext {
  history: TutorHistoryTurn[];
  searchQuery: string;
  activeTopicQuery: string | null;
  previouslyCitedPages: number[];
  isFollowUp: boolean;
  isDeepeningFollowUp: boolean;
  isNavigationCommand: boolean;
  refersToCurrentPage: boolean;
}

const NAVIGATION_CMD_RE =
  /^(?:please\s+)?(?:go\s+(?:back\s+)?to|open|jump\s+to|turn\s+(?:back\s+)?to|move\s+(?:back\s+)?to|show\s+(?:me\s+)?|take\s+me\s+to)\s+(?:the\s+)?(?:next\s+page|previous\s+page|prev\s+page|prior\s+page|(?:pdf\s+)?(?:page|pg\.?|p\.)\s*\d+|printed\s+page\s+\d+|chapter\s+\d+|section\s+\d+(?:\.\d+)*|(?:figure|fig\.?)\s*\d+(?:\.\d+)*|example\s+\d+(?:\.\d+)*|\d{1,4}\b)/i;

const RELATIVE_NAV_RE =
  /^(?:next\s+page|previous\s+page|prev\s+page|turn\s+the\s+page|go\s+back\s+a\s+page|back\s+a\s+page|go\s+forward|move\s+forward)(?:\s+please)?[?.! ]*$/i;

const CURRENT_PAGE_DEICTIC_RE =
  /\b(?:this\s+page|current\s+page|this\s+topic|this\s+section|this\s+chapter|this\s+concept|this\s+paragraph|this\s+table|this\s+diagram|this\s+figure|on\s+this\s+page|here|above)\b/i;

const FOLLOW_UP_RE =
  /\b(?:it|its|that|this|those|these|they|them|their|again|simpler|simplify|more\s+simply|elaborate|deeper|in\s+detail|more\s+detail|continue|go\s+on|keep\s+going|walk\s+me\s+through|examples?|another\s+one|next\s+concept|next\s+point|next\s+step|next\s+part|after\s+that|what\s+about|how\s+about|and\s+the\s+diagram|the\s+diagram|the\s+example|the\s+table|advantages?|disadvantages?|pros?\s+and\s+cons?|limitations?)\b/i;

const SHORT_CONTINUATION_RE =
  /^(?:why|how|tell\s+me\s+more|go\s+on|continue|next|keep\s+going|more|and\s+then|what\s+else|what'?s\s+next|(?:give\s+me\s+|show\s+me\s+)?(?:an?\s+|another\s+)?(?:real[\s-]world\s+|worked\s+)?examples?|explain\s+(?:the\s+)?(?:main\s+(?:things|points|concepts|ideas)|diagram|example|more)|what\s+about\s+the\s+(?:diagram|figure|example|table))[?.! ]*$/i;

const DEEPENING_RE =
  /\b(?:more|deeper|elaborate|next\s+concept|next\s+point|next\s+step|next\s+part|continue|go\s+on|what\s+else|what'?s\s+next|additional|rest\s+of|full\s+explanation|main\s+things|diagram|figure|example|applications?|advantages?|disadvantages?|pros|cons)\b/i;

const OFF_TOPIC_CASUAL_RE =
  /\b(?:write\s+(?:a\s+)?(?:poem|story|song|essay|email|letter|joke|rap)|tell\s+me\s+a\s+joke|recipe\s+for|what\s+should\s+i\s+(?:eat|wear|watch)|i(?:'m|\s+am)\s+(?:bored|tired|hungry|sad|happy|sleepy)|weather\s+(?:today|tomorrow)|cricket\s+score|movie\s+recommendation)\b/i;

function isNavOnly(q: string): boolean {
  return NAVIGATION_CMD_RE.test(q.trim()) || RELATIVE_NAV_RE.test(q.trim());
}

function isFollowUpUtterance(q: string): boolean {
  const trimmed = q.trim();
  if (!trimmed || isNavOnly(trimmed)) return false;
  if (/\b(?:pdf\s+)?page\s*\d+/i.test(trimmed)) return false;
  return SHORT_CONTINUATION_RE.test(trimmed) || FOLLOW_UP_RE.test(trimmed);
}

export function tutorContext(input: unknown, question: string): ResolvedTutorContext {
  const history: TutorHistoryTurn[] = [];
  const pageSet = new Set<number>();

  if (Array.isArray(input)) {
    for (const turn of input.slice(-8)) {
      if (typeof turn?.question !== 'string' || typeof turn.answer !== 'string') continue;
      const citedPages = Array.isArray(turn.citedPages)
        ? turn.citedPages.filter((n: unknown): n is number => Number.isInteger(n) && (n as number) > 0).slice(0, 12)
        : undefined;
      if (citedPages) {
        for (const p of citedPages) pageSet.add(p);
      }
      history.push({
        question: turn.question.slice(0, 400),
        answer: turn.answer.slice(0, 1200),
        ...(citedPages && citedPages.length > 0 ? { citedPages } : {}),
      });
    }
  }

  const trimmed = String(question || '').trim();
  const isNavigationCommand = isNavOnly(trimmed);
  const refersToCurrentPage = CURRENT_PAGE_DEICTIC_RE.test(trimmed);
  const isFollowUp = isFollowUpUtterance(trimmed);
  const isDeepeningFollowUp = isFollowUp && DEEPENING_RE.test(trimmed);

  // Find the most recent substantive non-deictic topic turn (skip greetings & bare nav commands)
  const activeTopicTurn = [...history]
    .reverse()
    .find(
      (turn) =>
        !isConversationalQuery(turn.question) &&
        !isNavOnly(turn.question) &&
        !SHORT_CONTINUATION_RE.test(turn.question) &&
        !(
          CURRENT_PAGE_DEICTIC_RE.test(turn.question) &&
          turn.question.split(/\s+/).length <= 8
        )
    );

  // If the last turn was an explicit page navigation command (e.g., "open page 15"),
  // prefer the currently open page rather than an older topic from before the jump.
  const lastTurn = history[history.length - 1];
  const lastWasNavigation = Boolean(lastTurn && isNavOnly(lastTurn.question));

  const activeTopicQuery =
    activeTopicTurn && !(refersToCurrentPage && lastWasNavigation)
      ? activeTopicTurn.question
      : null;

  const shouldCarryTopic =
    !isNavigationCommand &&
    isFollowUp &&
    Boolean(activeTopicQuery) &&
    !(refersToCurrentPage && lastWasNavigation);

  const searchQuery = shouldCarryTopic
    ? `${activeTopicQuery} ${trimmed}`
    : trimmed;

  return {
    history,
    searchQuery,
    activeTopicQuery,
    previouslyCitedPages: Array.from(pageSet).sort((a, b) => a - b),
    isFollowUp,
    isDeepeningFollowUp,
    isNavigationCommand,
    refersToCurrentPage,
  };
}

/**
 * Determines whether the existing AI Tutor should query the uploaded textbook.
 * For any academic/topic/follow-up/navigation query, the textbook MUST be searched.
 * Only pure greetings/social chat and clearly off-topic personal requests skip lookup.
 */
export function shouldUseTextbookForTutor(
  query: string,
  context?: Pick<ResolvedTutorContext, 'activeTopicQuery' | 'isFollowUp' | 'isNavigationCommand' | 'refersToCurrentPage'>,
  hasCurrentPage = false
): boolean {
  const trimmed = String(query || '').trim();
  if (!trimmed) return false;
  if (isConversationalQuery(trimmed)) return false;
  if (OFF_TOPIC_CASUAL_RE.test(trimmed)) return false;
  if (context?.isNavigationCommand) return true;
  if (context?.refersToCurrentPage && hasCurrentPage) return true;
  if (context?.isFollowUp && (context.activeTopicQuery || hasCurrentPage)) return true;
  if (needsTextbook(trimmed)) return true;
  // Every substantive learning/topic question searches the uploaded textbook!
  return trimmed.replace(/[^a-zA-Z0-9]/g, '').length >= 2;
}

// Keep backward-compatible export for any caller referencing needsTextbook directly
export function needsTextbook(query: string) {
  return (
    NAVIGATION_CMD_RE.test(query.trim()) ||
    RELATIVE_NAV_RE.test(query.trim()) ||
    /\b(?:pages?|text\s?book|pdf|chapter|syllabus|passage|module|diagram|figure|fig\.?|flowchart|vtu|marks?|question paper|my notes|this book|the book|the document|this section|this topic|this concept|this paragraph|this table|the graph|this graph|draw a graph|sketch|section\s+\d+|example\s+\d+|main\s+things?|key\s+concepts?)\b|\bp\.\s*\d+|\bpage\d+/i.test(
      query
    )
  );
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
