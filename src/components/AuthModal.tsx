import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useCampus } from '../context/CampusContext';
import { validateRegistrationInput } from '../lib/learningLogic';
import type { UserRole } from '../types/campus';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  onClose: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, initialMode = 'login', onClose }) => {
  const navigate = useNavigate();
  const { setCurrentUser, refreshState, showToast, switchRolePreview } = useCampus();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  React.useEffect(()=>{if(open)setMode(initialMode)},[open,initialMode]);
  const [fullName, setFullName] = useState('');
  const [invitation,setInvitation]=useState('');
  const [email, setEmail] = useState(import.meta.env.PROD?'':'priya.nair@campus.edu');
  const [password, setPassword] = useState(import.meta.env.PROD?'':'campus2026');
  const [requestedRole, setRequestedRole] = useState<'student' | 'teacher'>('student');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const routeForRole = (role: UserRole) => {
    if (role === 'teacher') return '/teacher';
    if (role === 'admin') return '/admin';
    return '/student';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    setFieldErrors({});

    if (mode === 'register') {
      const check = validateRegistrationInput({ fullName, email, password });
      if (!check.valid) {
        setFieldErrors(check.errors);
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName, email, password, requestedRole, invitation }),
        });
        const data = await res.json();
        if (!res.ok) {
          setServerError(data.error || 'Registration failed.');
          if (data.fieldErrors) setFieldErrors(data.fieldErrors);
          return;
        }
        if(import.meta.env.PROD && data.user.status!=='active'){
          showToast(data.notice || 'Waiting for administrator approval.');
          onClose();return;
        }
        await refreshState();
        setCurrentUser(data.user);
        showToast(data.notice || `Welcome to CampusConnect, ${data.user.fullName}.`);
        onClose();
        navigate(routeForRole(data.user.role));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!email.trim()) {
      setFieldErrors({ email: 'Enter your institutional email address.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.error || 'Sign in failed.');
        return;
      }
      await refreshState();
      setCurrentUser(data.user);
      showToast(`Signed in as ${data.user.fullName} (${data.user.role}).`);
      onClose();
      navigate(routeForRole(data.user.role));
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickPreview = (role: UserRole) => {
    switchRolePreview(role);
    onClose();
    navigate(routeForRole(role));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-md rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E2DC] dark:border-[#26292E] pb-4">
          <div>
            <h2
              id="auth-dialog-title"
              className="font-editorial text-2xl font-medium text-[#18181B] dark:text-[#F4F4F5]"
            >
              {mode === 'login' ? 'Sign in to CampusConnect' : 'Create Campus Account'}
            </h2>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              {mode === 'login'
                ? 'Access your enrolled courses, textbooks, and AI workspace.'
                : 'Public registration provisions Student accounts by default.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication dialog"
            className="rounded-lg p-2 text-[#57534E] hover:bg-[#EFECE5] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex gap-1 rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setFieldErrors({});
              setServerError('');
            }}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'login'
                ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5] shadow-xs'
                : 'text-[#57534E] dark:text-[#A1A1AA]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setEmail('');
              setPassword('');
              setFieldErrors({});
              setServerError('');
            }}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'register'
                ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5] shadow-xs'
                : 'text-[#57534E] dark:text-[#A1A1AA]'
            }`}
          >
            Register
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-fullname" className="block text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
                Full name
              </label>
              <input
                id="auth-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ananya Verma"
                className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
              />
              {fieldErrors.fullName && (
                <p className="mt-1 text-xs text-[#B91C1C] dark:text-[#F87171]">{fieldErrors.fullName}</p>
              )}
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
              Institutional email
            </label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@campus.edu"
              className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
            />
            {fieldErrors.email && (
              <p className="mt-1 text-xs text-[#B91C1C] dark:text-[#F87171]">{fieldErrors.email}</p>
            )}
          </div>

          <div>
            {import.meta.env.PROD && mode==='register' && <label className="block mb-3 text-xs">Campus invitation code
              <input required type="password" autoComplete="off" className="block w-full rounded border bg-transparent p-2" value={invitation} onChange={e=>setInvitation(e.target.value)}/>
            </label>}
            <label htmlFor="auth-password" className="block text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode==='login'?'Password':'Minimum 10 characters'}
              className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
            />
            {fieldErrors.password && (
              <p className="mt-1 text-xs text-[#B91C1C] dark:text-[#F87171]">{fieldErrors.password}</p>
            )}
          </div>

          {mode === 'register' && (
            <div>
              <label htmlFor="auth-role" className="block text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
                Account type
              </label>
              <select
                id="auth-role"
                value={requestedRole}
                onChange={(e) => setRequestedRole(e.target.value as 'student' | 'teacher')}
                className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
              >
                <option value="student">Student (Immediate enrollment access)</option>
                <option value="teacher">Faculty (Requires Administrator verification)</option>
              </select>
              <p className="mt-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Administrator privileges cannot be self-assigned through public signup.
              </p>
            </div>
          )}

          {serverError && (
            <p className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/5 px-3 py-2 text-xs text-[#B91C1C] dark:text-[#F87171]">
              {serverError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2.5 text-sm font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors disabled:opacity-60"
          >
            {submitting ? 'Authenticating...' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        {!import.meta.env.PROD && <div className="mt-5 border-t border-[#E5E2DC] dark:border-[#26292E] pt-4">
          <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
            Or enter a verified role preview directly
          </p>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => handleQuickPreview('student')}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-2.5 py-2 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap"
            >
              Student
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreview('teacher')}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-2.5 py-2 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap"
            >
              Teacher
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreview('admin')}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-2.5 py-2 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap"
            >
              Admin
            </button>
          </div>
        </div>}
      </div>
    </div>
  );
};
