import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNextSm2Review,
  canAccessDocument,
  canManageDocument,
  generateBalancedStudyBlocks,
  resolvePublicSignupRole,
  validateAssignmentInput,
  validateRegistrationInput,
} from './learningLogic';

test('SM-2 spaced repetition advances intervals on good recall and resets on lapse', () => {
  const baseDate = new Date('2026-11-19T10:00:00Z');
  const first = calculateNextSm2Review(
    { easeFactor: 2.5, intervalDays: 1, repetitions: 0 },
    4,
    baseDate
  );
  assert.equal(first.repetitions, 1);
  assert.equal(first.intervalDays, 1);
  assert.equal(first.nextReviewDate, '2026-11-20');

  const second = calculateNextSm2Review(first, 5, baseDate);
  assert.equal(second.repetitions, 2);
  assert.equal(second.intervalDays, 6);
  assert.ok(second.easeFactor >= 2.5);

  const lapsed = calculateNextSm2Review(second, 1, baseDate);
  assert.equal(lapsed.repetitions, 0);
  assert.equal(lapsed.intervalDays, 1);
});

test('public signup enforces student default and never self-assigns admin', () => {
  const adminAttempt = resolvePublicSignupRole('admin');
  assert.equal(adminAttempt.assignedRole, 'student');
  assert.equal(adminAttempt.status, 'active');

  const teacherAttempt = resolvePublicSignupRole('teacher');
  assert.equal(teacherAttempt.assignedRole, 'teacher');
  assert.equal(teacherAttempt.status, 'pending_verification');
});

test('RBAC document ownership and class access checks enforce boundaries', () => {
  const doc = { ownerId: 'teacher-1', sharedClassIds: ['cls-cse-5a'] };

  assert.equal(canManageDocument({ id: 'teacher-1', role: 'teacher', status: 'active' }, doc), true);
  assert.equal(canManageDocument({ id: 'teacher-2', role: 'teacher', status: 'active' }, doc), false);
  assert.equal(
    canManageDocument({ id: 'teacher-1', role: 'teacher', status: 'pending_verification' }, doc),
    false
  );
  assert.equal(canManageDocument({ id: 'admin-1', role: 'admin', status: 'active' }, doc), true);

  assert.equal(
    canAccessDocument({ id: 'stu-1', role: 'student', status: 'active', classIds: ['cls-cse-5a'] }, doc),
    true
  );
  assert.equal(
    canAccessDocument({ id: 'stu-2', role: 'student', status: 'active', classIds: ['cls-ece-5b'] }, doc),
    false
  );
});

test('form validators reject empty or invalid submissions', () => {
  const badReg = validateRegistrationInput({ fullName: 'A', email: 'not-an-email', password: '123' });
  assert.equal(badReg.valid, false);
  assert.ok(badReg.errors.fullName && badReg.errors.email && badReg.errors.password);

  const badAssgn = validateAssignmentInput({
    title: 'Hi',
    description: 'short',
    dueDate: '',
    maxMarks: 0,
  });
  assert.equal(badAssgn.valid, false);
  assert.ok(badAssgn.errors.title && badAssgn.errors.dueDate && badAssgn.errors.maxMarks);
});

test('generateBalancedStudyBlocks schedules sessions across the week', () => {
  const blocks = generateBalancedStudyBlocks(
    [{ subjectCode: 'CS501', title: 'B+ Tree Lab', dueDate: '2026-11-26' }],
    [{ subjectCode: 'CS502', topic: 'Virtual Memory Paging' }],
    3
  );
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].priority, 'high');
});
