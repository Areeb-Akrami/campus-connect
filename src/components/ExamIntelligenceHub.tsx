import React, { useState } from 'react';
import { useCampus } from '../context/CampusContext';
import { PyqExplorerView } from './exam-intelligence/PyqExplorerView';
import { SchemeEvaluationView } from './exam-intelligence/SchemeEvaluationView';
import { AnswerEvaluatorView } from './exam-intelligence/AnswerEvaluatorView';
import { ExamPrepPlannerView } from './exam-intelligence/ExamPrepPlannerView';
import {
  SubjectExamIntelligenceWorkspace,
  type SubjectWorkspaceTab,
} from './exam-intelligence/SubjectExamIntelligenceWorkspace';

export type ExamIntelligenceTabId =
  | 'exam-subject'
  | 'exam-pyq'
  | 'exam-repeated'
  | 'exam-analytics'
  | 'exam-important'
  | 'exam-schemes'
  | 'exam-evaluator'
  | 'exam-generator'
  | 'exam-planner';

interface ExamIntelligenceHubProps {
  activePage: ExamIntelligenceTabId;
  onSelectPage: (tab: ExamIntelligenceTabId) => void;
}

const HUB_TO_WORKSPACE_TAB: Partial<Record<ExamIntelligenceTabId, SubjectWorkspaceTab>> = {
  'exam-subject': 'overview',
  'exam-repeated': 'repeated',
  'exam-analytics': 'analytics',
  'exam-important': 'important',
  'exam-generator': 'generator',
};

export const ExamIntelligenceHub: React.FC<ExamIntelligenceHubProps> = ({
  activePage,
  onSelectPage,
}) => {
  const { state } = useCampus();
  const [selectedSubjectCode, setSelectedSubjectCode] = useState<string>('BCS501');
  const [workspaceSubTab, setWorkspaceSubTab] = useState<SubjectWorkspaceTab>('overview');

  const examData = state.examIntelligence;
  const isUnifiedSubjectWorkspace =
    activePage === 'exam-subject' ||
    activePage === 'exam-repeated' ||
    activePage === 'exam-analytics' ||
    activePage === 'exam-important' ||
    activePage === 'exam-generator';

  const resolvedWorkspaceTab: SubjectWorkspaceTab =
    activePage === 'exam-subject'
      ? workspaceSubTab
      : HUB_TO_WORKSPACE_TAB[activePage] || 'overview';

  const handleWorkspaceTabChange = (nextSubTab: SubjectWorkspaceTab) => {
    setWorkspaceSubTab(nextSubTab);
    if (nextSubTab === 'repeated') {
      onSelectPage('exam-repeated');
    } else if (nextSubTab === 'analytics') {
      onSelectPage('exam-analytics');
    } else if (nextSubTab === 'important') {
      onSelectPage('exam-important');
    } else if (nextSubTab === 'generator') {
      onSelectPage('exam-generator');
    } else {
      onSelectPage('exam-subject');
    }
  };

  const handleJumpToSubjectAnalysis = (subjectCode: string) => {
    setSelectedSubjectCode(subjectCode.trim().toUpperCase());
    setWorkspaceSubTab('overview');
    onSelectPage('exam-subject');
  };

  return (
    <div className="space-y-6">
      {isUnifiedSubjectWorkspace && (
        <SubjectExamIntelligenceWorkspace
          subjectCode={selectedSubjectCode}
          activeTab={resolvedWorkspaceTab}
          onSelectSubject={(code) => setSelectedSubjectCode(code)}
          onSelectTab={handleWorkspaceTabChange}
        />
      )}

      {activePage === 'exam-pyq' && (
        <PyqExplorerView
          papers={examData.pyqPapers}
          selectedSubject={selectedSubjectCode}
          onAnalyzeSubject={handleJumpToSubjectAnalysis}
        />
      )}

      {activePage === 'exam-evaluator' && <AnswerEvaluatorView initialCode={selectedSubjectCode} />}
      {activePage === 'exam-schemes' && (
        <SchemeEvaluationView
          schemes={examData.evaluationSchemes}
          selectedSubject={selectedSubjectCode}
          onAnalyzeSubject={handleJumpToSubjectAnalysis}
        />
      )}

      {activePage === 'exam-planner' && (
        <ExamPrepPlannerView
          upcomingExams={examData.upcomingExams}
          prepPlanTasks={examData.prepPlanTasks}
        />
      )}
    </div>
  );
};
