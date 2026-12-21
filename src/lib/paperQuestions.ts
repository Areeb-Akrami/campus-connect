export interface PaperQuestion {
  id: string;
  page: number;
  label: string;
  text: string;
  marks?: number;
}
export interface PaperIndex {
  questions: PaperQuestion[];
  total: number;
  processed: number;
  unreadable: number[];
}

// Keep the paper's own numbering. Different exams and modules can reuse it.
export function indexPaper(pages: string[], total: number): PaperIndex {
  const questions: PaperQuestion[] = [];
  const unreadable: number[] = [];
  let module = '', number = '', part = '', paper = '';
  const direct = /^(?:what|why|when|where|how|who|which|explain|define|draw|write|list|describe|discuss|illustrate|compare|contrast|differentiate|distinguish|calculate|derive|find|solve|show|state|prove|design|determine|evaluate|outline|give|enumerate|with (?:a |an )?neat)\b/i;
  for (const [index, raw] of pages.entries()) {
    const page = index + 1;
    if (!raw.trim()) { unreadable.push(page); number = part = ''; continue; }
    let body = '', label = '', nested = false;
    function finish(marks?: number) {
      if (body.trim()) questions.push({id: page + '-' + questions.length, page, label, text: body.trim(), marks});
      body = label = '';
      nested = false;
    }
    for (let line of raw.split('\n')) {
      line = line.trim().replace(/\s+/g,' ');
      if (!line) continue;
      const exam = line.match(/Degree Examination,\s*(.+)$/i);
      if (exam || /^Model Question Paper/i.test(line) || /^QUESTION SHORTLIST/i.test(line)) {
        finish();
        paper = exam?.[1] || (/^Model/i.test(line) ? 'Model paper' : 'Shortlist');
        module = number = part = '';
        continue;
      }
      const heading = line.match(/^module\s*[-–—:]?\s*(\d+)\b/i);
      if (heading) { finish(); module = 'Module ' + heading[1]; number = part = ''; continue; }
      if (/^(?:OR$|\d+\/\d+ papers|Page \d|USN\b|\d+ of \d+|Ans(?:wer)?\s*[:.]|Solution\s*:|Course Outcomes|REVISED BLOOMS)/i.test(line)) {
        finish(); continue;
      }
      const main = line.match(/^Q(?:uestion)?\s*[.:]?\s*(\d{1,3})[.):]?\s*(?:\(?([a-h])[.)]\s*|([a-h])\s+)?(.*)$/i);
      const numbered = line.match(/^(\d{1,3})[.)]\s+(.+)/);
      const sub = number && line.match(/^\(?([a-h])(?:[.)]|\s(?=[A-Z]))\s*(.+)$/);
      if (main) {
        finish();
        number = String(Number(main[1]));
        part = main[2]?.toLowerCase() || main[3] || '';
        line = main[4];
        if (main[3] === 'A') { part = ''; line = 'A ' + line; }
      } else if (sub && body && part && sub[1] <= part) {
        // A list restarting at (a) within an unclosed subpart belongs to it.
        nested = true;
      } else if (sub && !nested && (!part || sub[1] > part)) {
        finish(); part = sub[1]; line = sub[2];
      } else if (numbered && (direct.test(numbered[2]) || numbered[2].includes('?') || paper === 'Shortlist')) {
        finish(); number = numbered[1]; part = ''; line = numbered[2];
      } else if (!body && !paper && !label && direct.test(line) && line.endsWith('?')) {
        number = part = '';
        label = 'Question';
      } else if (!body && !label) continue;
      if (number) label = [paper,module,'Q' + number + part].filter(Boolean).join(' · ');
      const end = line.match(/(?:^|\s)(?:(\d{1,2})\s+L\d\s+CO\d|L\d(?:,\s*L\d)*\s+[\d, ]+\s+(\d{1,2})|\(?(\d{1,2})\s*marks?\)?)$/i);
      body = (body + ' ' + (end ? line.slice(0,end.index) : line)).trim();
      if (end) finish(Number(end[1] || end[2] || end[3]));
      else if (!number && line.endsWith('?')) finish();
    }
    finish();
  }
  return {questions, total, processed:pages.length, unreadable};
}
