/**
 * Conversational and Greeting Handler for CampusConnect AI.
 * Handles casual greetings, gratitude, bot identity, wellbeing ("how are you"), and help queries
 * so users aren't served a rigid 10-mark VTU exam template when they converse casually.
 */

export function isConversationalQuery(query: string): boolean {
  const q = String(query || '')
    .trim()
    .toLowerCase()
    .replace(/[!?.,;:~]+$/, '')
    .trim();

  if (!q) return false;

  // Wellbeing queries (e.g. "how are you", "how are u", "how r u", "how is it going", "how's it going", "how do you do")
  const wellbeingPattern =
    /^(how\s+(are\s+(you|u|ya)|r\s+u|is\s+it\s+going|are\s+you\s+doing|do\s+you\s+do|goes\s+it)|how's\s+it\s+going|hows\s+it\s+going)(\s+(today|bro|buddy|friend|ai))?$/i;
  if (wellbeingPattern.test(q)) return true;

  // Exact or addressed greetings (e.g. "hi", "hello", "hey there", "hi bro", "good morning", "yo")
  const greetingPattern =
    /^(hi|hello|hey|hiya|howdy|hola|greetings|namaste|good\s+(morning|afternoon|evening|day)|yo|sup|wassup|whats\s+up|what's\s+up)(\s+(there|bro|sir|buddy|ai|bot|campusconnect|team|friend))?$/i;
  if (greetingPattern.test(q)) return true;

  // Gratitude / Affirmation (e.g. "thanks", "thank you", "great", "ok", "cool")
  const gratitudePattern =
    /^(thanks|thank\s+you|thank\s+u|thx|ty|great|awesome|cool|ok|okay|k|nice|perfect|got\s+it|understood|good\s+job|well\s+done)$/i;
  if (gratitudePattern.test(q)) return true;

  // Identity / Capabilities / Help (e.g. "who are you", "what can you do", "help", "who made you")
  const identityPattern =
    /^(who\s+(are\s+you|made\s+you|created\s+you)|what\s+is\s+your\s+name|what\s+can\s+you\s+do|what\s+do\s+you\s+do|tell\s+me\s+about\s+yourself|how\s+can\s+you\s+help(\s+me)?|how\s+to\s+use(\s+this)?|help(\s*me)?|what\s+is\s+this(\s+app)?|are\s+you\s+(an?\s+ai|real|a\s+bot))$/i;
  if (identityPattern.test(q)) return true;

  // Farewells (e.g. "bye", "goodbye", "see you")
  const farewellPattern = /^(bye|goodbye|cya|see\s+you|good\s+night|exit|quit|see\s+ya)$/i;
  if (farewellPattern.test(q)) return true;

  return false;
}

export interface ConversationalResponseParams {
  query: string;
  docTitle: string;
  currentPage?: number;
  chapter?: string;
}

export function generateConversationalResponse(params: {
  query: string;
  docTitle: string;
  currentPage?: number;
  chapter?: string;
}): {
  text: string;
  followUps: string[];
} {
  const q = String(params.query || '')
    .trim()
    .toLowerCase()
    .replace(/[!?.,;:~]+$/, '')
    .trim();

  const pageNum = params.currentPage || 1;
  const chapterStr = params.chapter ? ` (${params.chapter})` : '';

  // 1. Wellbeing ("how are you")
  if (
    /^(how\s+(are\s+(you|u|ya)|r\s+u|is\s+it\s+going|are\s+you\s+doing|do\s+you\s+do|goes\s+it)|how's\s+it\s+going|hows\s+it\s+going)/i.test(
      q
    )
  ) {
    return {
      text: [
        `I'm doing great, thank you for asking! 😊 Ready and energized to help you study **"${params.docTitle}"**.`,
        '',
        `You're currently on **PDF Page ${pageNum}**${chapterStr}. Here is what I can do for you right now:`,
        `- 🎯 **VTU Exam Answers:** Ask for a **2, 5, or 10-Mark** structured exam answer complete with neat diagrams, principles, and comparison tables.`,
        `- 📊 **Original Textbook Diagrams:** Ask about technical figures (e.g. twisted-pair cables, network topologies, OSI model) to inspect original book diagrams.`,
        `- 📖 **Page Breakdown:** Ask *"Explain PDF page ${pageNum}"* to get a detailed breakdown of the active page.`,
        `- 🌐 **Online Research:** Ask to compare with IEEE / RFC standards or search recent online documentation.`,
        '',
        `What topic would you like to prepare today?`,
      ].join('\n'),
      followUps: [
        `Explain page ${pageNum}`,
        'Explain twisted-pair cable with diagram (10 Marks)',
        'Explain Network Topologies (10 Marks)',
      ],
    };
  }

  // 2. Gratitude / Affirmation
  if (
    /^(thanks|thank\s+you|thank\s+u|thx|ty|great|awesome|cool|ok|okay|k|nice|perfect|got\s+it|understood|good\s+job|well\s+done)$/i.test(
      q
    )
  ) {
    return {
      text: `You're very welcome! 😊 Feel free to ask about any concept, equation, or diagram from **${params.docTitle}** whenever you're ready.`,
      followUps: [
        `Explain page ${pageNum}`,
        'Predict 5-mark VTU questions',
        'Summarize this chapter',
      ],
    };
  }

  // 3. Identity / Help / Capabilities
  if (
    /^(who\s+(are\s+you|made\s+you|created\s+you)|what\s+is\s+your\s+name|what\s+can\s+you\s+do|what\s+do\s+you\s+do|tell\s+me\s+about\s+yourself|how\s+can\s+you\s+help|how\s+to\s+use|help|what\s+is\s+this|are\s+you)/i.test(
      q
    )
  ) {
    return {
      text: [
        `👋 I am **CampusConnect Superintelligence AI**, your academic study companion and VTU exam tutor for **${params.docTitle}**.`,
        '',
        `### How I can help you:`,
        `- **🎓 VTU Exam Notes:** Ask me to write a **2, 5, or 10-mark** answer for any syllabus topic, formatted exactly to VTU evaluation schemes with headings, principles, and exam tips.`,
        `- **📊 Authentic Textbook Diagrams:** I extract and retrieve high-resolution original textbook diagrams directly from your book (no redrawn AI approximations).`,
        `- **📖 Page-Aware Walkthroughs:** Ask me to *"Explain PDF page ${pageNum}"* or *"Summarize the current page"*.`,
        `- **⚡ Dual AI Engine (Local + Online):** Powered by local Ollama vision and reasoning models on your machine with seamless cloud failover and live online web search capabilities.`,
        `- **📝 Question Prediction:** Predict high-frequency VTU examination questions by chapter and module.`,
        '',
        `Pick a prompt below or type any question to begin!`,
      ].join('\n'),
      followUps: [
        `Explain page ${pageNum}${chapterStr}`,
        'Explain the OSI 7-Layer Reference Model with diagram',
        'Predict important VTU questions (2, 5 & 10 marks)',
      ],
    };
  }

  // 4. Farewells
  if (/^(bye|goodbye|cya|see\s+you|good\s+night|exit|quit|see\s+ya)$/i.test(q)) {
    return {
      text: `Goodbye! Best of luck with your studies and preparation! 🚀 Return anytime you need help revising.`,
      followUps: [`Explain page ${pageNum}`, 'Predict important exam questions'],
    };
  }

  // 5. Default: Greeting (e.g. "hi", "hello", "hey")
  return {
    text: [
      `Hello! 👋 I'm **CampusConnect AI**, your study companion for **"${params.docTitle}"**.`,
      '',
      `You are currently viewing **PDF Page ${pageNum}**${chapterStr}.`,
      '',
      `What would you like to explore? You can:`,
      `- Ask any concept or syllabus question (e.g. *"Explain twisted-pair cable"* or *"Explain Network Topologies"*).`,
      `- Request a **2, 5, or 10-Mark** exam-ready answer with verified textbook diagrams.`,
      `- Ask *"Explain this page"* to break down the active textbook page.`,
      '',
      `How can I help you today?`,
    ].join('\n'),
    followUps: [
      'Explain twisted-pair cable with diagram (10 Marks)',
      'Explain Network Topologies with diagrams (10 Marks)',
      `Explain page ${pageNum}`,
    ],
  };
}
