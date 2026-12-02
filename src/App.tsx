import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { CampusProvider } from './context/CampusContext';
import { LandingPage } from './components/LandingPage';
import { StudentPortal } from './components/StudentPortal';
import { TeacherPortal } from './components/TeacherPortal';
import { AdminPortal } from './components/AdminPortal';
import { AiTextbookReader } from './components/AiTextbookReader';

const AutoStartGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('autostart') === '1' && location.pathname === '/') {
      navigate('/student', { replace: true });
    }
  }, [location, navigate]);

  return <>{children}</>;
};

export function App() {
  return (
    <CampusProvider>
      <BrowserRouter>
        <AutoStartGuard>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/student" element={<StudentPortal />} />
            <Route path="/teacher" element={<TeacherPortal />} />
            <Route path="/admin" element={<AdminPortal />} />
            <Route path="/reader" element={<AiTextbookReader />} />
            <Route path="/reader/:docId" element={<AiTextbookReader />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AutoStartGuard>
      </BrowserRouter>
    </CampusProvider>
  );
}

export default App;
