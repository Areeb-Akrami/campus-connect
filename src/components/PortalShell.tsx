import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  LogOut,
  Menu,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import { BrandMark } from './BrandMark';
import type { UserRole } from '../types/campus';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export interface NavSection {
  id: string;
  title?: string;
  items: NavItem[];
}

interface PortalShellProps {
  portalTitle: string;
  role: UserRole;
  navItems: NavItem[];
  navSections?: NavSection[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export const PortalShell: React.FC<PortalShellProps> = ({
  portalTitle,
  role,
  navItems,
  navSections,
  activeTab,
  onSelectTab,
  headerAction,
  children,
}) => {
  const navigate = useNavigate();
  const { currentUser, theme, toggleTheme, switchRolePreview } = useCampus();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (currentUser.role !== role) {
      if(import.meta.env.PROD)navigate('/'+currentUser.role,{replace:true});
      else switchRolePreview(role);
    }
  }, [role, currentUser.role, switchRolePreview]);

  const handleRoleSwitch = (nextRole: UserRole) => {
    switchRolePreview(nextRole);
    navigate(`/${nextRole}`);
  };

  const resolvedSections: NavSection[] =
    navSections && navSections.length > 0
      ? navSections
      : [{ id: 'primary', items: navItems }];

  const allNavItems = resolvedSections.flatMap((s) => s.items);
  const activeSection = resolvedSections.find((s) => s.items.some((i) => i.id === activeTab));
  const activeNavItem = allNavItems.find((n) => n.id === activeTab);
  const primaryMobileNav = navItems.slice(0, 4);

  return (
    <div className="min-h-screen bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5] md:flex">
      {/* Desktop Left Workspace Rail */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col border-r border-[#E5E2DC] dark:border-[#26292E] bg-[#EFECE5]/55 dark:bg-[#121417]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-left focus-visible:outline-2 focus-visible:outline-[#1B5E4B]"
          >
            <BrandMark />
          </button>
        </div>

        {/* Workspace Role Switcher for Multi-Portal Review */}
        <div className="px-4 pt-4">
          <p className="px-1 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA]">
            Workspace View
          </p>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-[#E5E2DC]/70 dark:bg-[#1D2025] p-1">
            {(['student', 'teacher', 'admin'] as UserRole[]).filter(r=>!import.meta.env.PROD || currentUser.role===r).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleRoleSwitch(r)}
                className={`rounded-md py-1 text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                  role === r
                    ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5] shadow-xs'
                    : 'text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <nav aria-label={`${portalTitle} navigation`} className="mt-4 flex-1 overflow-y-auto px-3 pb-4">
          {resolvedSections.map((section, sectionIdx) => (
            <div
              key={section.id}
              className={
                sectionIdx > 0
                  ? 'mt-4 pt-4 border-t border-[#E5E2DC] dark:border-[#26292E]'
                  : undefined
              }
            >
              {section.title && (
                <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                  {section.title}
                </p>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTab(item.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#FFFFFF] dark:bg-[#1D2025] text-[#1B5E4B] dark:text-[#34A07D] shadow-2xs'
                          : 'text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#FFFFFF]/60 dark:hover:bg-[#1D2025]/60 hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="font-mono text-xs text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="pt-3 mt-4 border-t border-[#E5E2DC] dark:border-[#26292E]">
            <button
              type="button"
              onClick={() => navigate('/reader/doc-dbms-internals')}
              className="flex w-full items-center gap-2.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-2.5 text-sm font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap"
            >
              <BookOpen className="h-4 w-4 shrink-0" />
              <span>AI Textbook Reader</span>
            </button>
          </div>
        </nav>

        {/* Account & Theme Footer */}
        <div className="border-t border-[#E5E2DC] dark:border-[#26292E] p-4">
          <div className="flex items-center gap-3">
            {currentUser.avatarUrl ? (
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.fullName}
                referrerPolicy="no-referrer"
                className="h-9 w-9 rounded-full object-cover border border-[#E5E2DC] dark:border-[#26292E]"
              />
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] text-xs font-semibold text-white dark:text-[#0D0E10]">
                {currentUser.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {currentUser.fullName}
              </p>
              <p className="truncate font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                {currentUser.rollOrEmployeeId}
              </p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#FFFFFF] dark:hover:bg-[#1D2025] transition-colors"
            >
              {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              {theme === 'light' ? 'Dark' : 'Light'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#FFFFFF] dark:hover:bg-[#1D2025] transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              Home
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        {/* Compact Top Header (Desktop contextual breadcrumb + Mobile compact header) */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/95 dark:bg-[#0D0E10]/95 px-4 sm:px-6 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden rounded-lg p-2 text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="font-medium text-[#57534E] dark:text-[#A1A1AA] hidden sm:inline whitespace-nowrap">
                {portalTitle}
              </span>
              {activeSection?.title && (
                <>
                  <span className="text-[#57534E] hidden sm:inline" aria-hidden="true">
                    /
                  </span>
                  <span className="font-medium text-[#57534E] dark:text-[#A1A1AA] hidden sm:inline whitespace-nowrap">
                    {activeSection.title}
                  </span>
                </>
              )}
              <span className="text-[#57534E] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {activeNavItem?.label || 'Overview'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerAction}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="md:hidden rounded-lg p-2 text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
            >
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
          {children}
        </main>
      </div>

      {/* Dedicated Mobile Bottom Navigation (56px height, clean thumb-first targets) */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed inset-x-0 bottom-0 z-20 flex h-14 items-center justify-around border-t border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF]/95 dark:bg-[#15171A]/95 px-2 backdrop-blur-sm md:hidden"
      >
        {primaryMobileNav.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex min-w-[64px] flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium ${
                active
                  ? 'text-[#1B5E4B] dark:text-[#34A07D]'
                  : 'text-[#57534E] dark:text-[#A1A1AA]'
              }`}
            >
              {item.icon}
              <span className="max-w-[72px] truncate">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => navigate('/reader/doc-dbms-internals')}
          className="flex min-w-[64px] flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D]"
        >
          <BookOpen className="h-4 w-4" />
          <span>AI Reader</span>
        </button>
      </nav>

      {/* Mobile Slide-Over Drawer for Full Navigation + Role Switch */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="w-72 max-w-[85vw] flex flex-col border-r border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
              <BrandMark />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-2 text-[#57534E] dark:text-[#A1A1AA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-1 rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1">
              {(['student', 'teacher', 'admin'] as UserRole[]).filter(r=>!import.meta.env.PROD || currentUser.role===r).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleRoleSwitch(r);
                  }}
                  className={`rounded-md py-1.5 text-xs font-semibold capitalize ${
                    role === r
                      ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                      : 'text-[#57534E] dark:text-[#A1A1AA]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <div className="mt-4 flex-1 overflow-y-auto">
              {resolvedSections.map((section, sectionIdx) => (
                <div
                  key={section.id}
                  className={
                    sectionIdx > 0
                      ? 'mt-4 pt-4 border-t border-[#E5E2DC] dark:border-[#26292E]'
                      : undefined
                  }
                >
                  {section.title && (
                    <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                      {section.title}
                    </p>
                  )}
                  <div className="space-y-1">
                    {section.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                          activeTab === item.id
                            ? 'bg-[#FFFFFF] dark:bg-[#1D2025] text-[#1B5E4B] dark:text-[#34A07D]'
                            : 'text-[#57534E] dark:text-[#A1A1AA]'
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                navigate('/');
              }}
              className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] py-2.5 text-xs font-semibold"
            >
              <LogOut className="h-3.5 w-3.5" />
              Back to Landing Page
            </button>
            {import.meta.env.PROD && <form method="post" action="/_lock">
              <button type="submit" className="w-full py-3 text-sm font-semibold underline">Lock workspace</button>
            </form>}
          </div>
          <button
            type="button"
            aria-label="Dismiss menu backdrop"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/40"
          />
        </div>
      )}
    </div>
  );
};
