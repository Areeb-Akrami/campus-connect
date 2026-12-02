import type {
  AcademicDocument,
  Assignment,
  Flashcard,
  StudySession,
  UserProfile,
  UserRole,
} from '../types/campus';

/**
 * SM-2 Spaced Repetition scheduling algorithm.
 * quality: 0-5 (0-2 = lapse/reset, 3 = hard, 4 = good, 5 = easy)
 */
export function calculateNextSm2Review(
  card: Pick<Flashcard, 'easeFactor' | 'intervalDays' | 'repetitions'>,
  quality: number,
  nowDate = new Date()
): {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewDate: string;
} {
  const q = Math.max(0, Math.min(5, Math.round(quality)));
  let repetitions = card.repetitions;
  let intervalDays = card.intervalDays;
  let easeFactor = card.easeFactor;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(intervalDays * easeFactor);
    }
    repetitions += 1;
  }

  easeFactor = Number(
    Math.max(1.3, easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)
  );

  const next = new Date(nowDate.getTime() + intervalDays * 86400000);
  const nextReviewDate = next.toISOString().slice(0, 10);

  return { easeFactor, intervalDays, repetitions, nextReviewDate };
}

/**
 * Public registration security invariant:
 * Self-signup ALWAYS yields a 'student' role. Teacher accounts require admin verification,
 * and admin accounts can never be self-assigned through public registration.
 */
export function resolvePublicSignupRole(requestedRole?: string): {
  assignedRole: UserRole;
  status: 'active' | 'pending_verification';
  notice?: string;
} {
  if (requestedRole === 'teacher') {
    return {
      assignedRole: 'teacher',
      status: 'pending_verification',
      notice: 'Faculty accounts require administrator verification before document publishing is enabled.',
    };
  }
  return {
    assignedRole: 'student',
    status: 'active',
  };
}

/**
 * Strict ownership & RBAC guard for learning resources.
 */
export function canManageDocument(
  user: Pick<UserProfile, 'id' | 'role' | 'status'>,
  doc: Pick<AcademicDocument, 'ownerId'>
): boolean {
  if (user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  if (doc.ownerId === user.id) return true;
  return false;
}

export function canAccessDocument(
  user: Pick<UserProfile, 'id' | 'role' | 'status' | 'classIds'>,
  doc: Pick<AcademicDocument, 'ownerId' | 'sharedClassIds'>
): boolean {
  if (user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  if (doc.ownerId === user.id) return true;
  return doc.sharedClassIds.some((cid) => user.classIds.includes(cid));
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateRegistrationInput(input: {
  fullName: string;
  email: string;
  password: string;
}): ValidationResult {
  const errors: Record<string, string> = {};
  if (!input.fullName.trim() || input.fullName.trim().length < 2) {
    errors.fullName = 'Enter your full name (at least 2 characters).';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Enter a valid institutional email address.';
  }
  if (input.password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateAssignmentInput(input: {
  title: string;
  description: string;
  dueDate: string;
  maxMarks: number;
}): ValidationResult {
  const errors: Record<string, string> = {};
  if (!input.title.trim() || input.title.trim().length < 4) {
    errors.title = 'Assignment title must be at least 4 characters.';
  }
  if (!input.description.trim() || input.description.trim().length < 10) {
    errors.description = 'Provide clear instructions (at least 10 characters).';
  }
  if (!input.dueDate) {
    errors.dueDate = 'Select a submission deadline.';
  }
  if (!Number.isFinite(input.maxMarks) || input.maxMarks <= 0 || input.maxMarks > 500) {
    errors.maxMarks = 'Max marks must be between 1 and 500.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function generateBalancedStudyBlocks(
  assignments: Pick<Assignment, 'subjectCode' | 'title' | 'dueDate'>[],
  weakTopics: Array<{ subjectCode: string; topic: string; documentId?: string; pdfPage?: number }>,
  dailyHours: number
): StudySession[] {
  const minutesPerDay = Math.max(45, Math.min(360, Math.round(dailyHours * 60)));
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const baseDate = new Date('2026-11-23T09:00:00Z');
  const sessions: StudySession[] = [];

  const queue: Array<{
    subjectCode: string;
    topic: string;
    priority: 'high' | 'medium' | 'normal';
    documentId?: string;
    pdfPage?: number;
  }> = [
    ...assignments.slice(0, 3).map((a) => ({
      subjectCode: a.subjectCode,
      topic: `Assignment prep: ${a.title}`,
      priority: 'high' as const,
    })),
    ...weakTopics.map((w) => ({
      subjectCode: w.subjectCode,
      topic: `Revision: ${w.topic}`,
      priority: 'medium' as const,
      documentId: w.documentId,
      pdfPage: w.pdfPage,
    })),
  ];

  if (queue.length === 0) return [];

  let cursor = 0;
  for (let d = 0; d < days.length; d++) {
    const item = queue[cursor % queue.length];
    cursor += 1;
    const dateIso = new Date(baseDate.getTime() + d * 86400000).toISOString().slice(0, 10);
    sessions.push({
      id: `gen-study-${d + 1}-${Date.now()}`,
      subjectCode: item.subjectCode,
      topic: item.topic,
      dayLabel: days[d],
      dateIso,
      durationMinutes: Math.min(90, Math.max(45, Math.round(minutesPerDay * 0.6))),
      priority: item.priority,
      completed: false,
      documentId: item.documentId,
      pdfPage: item.pdfPage,
    });
  }

  return sessions;
}
