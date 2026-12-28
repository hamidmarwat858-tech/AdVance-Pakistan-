import { useEffect, useState } from 'react';
import type { AuthUser } from './lib/types';
import { tryRefreshSession } from './lib/api';
import { PlatformLanding } from './components/PlatformLanding';
import { DeveloperAuth } from './components/DeveloperAuth';
import { DeveloperDashboard } from './components/DeveloperDashboard';
import { SchoolPortalAuth } from './components/SchoolPortalAuth';
import { SchoolErpDashboard } from './components/SchoolErpDashboard';
import { PublicSchoolSite } from './components/PublicSchoolSite';

type RouteView =
  | { kind: 'landing' }
  | { kind: 'developer' }
  | { kind: 'portal' }
  | { kind: 'school_site'; slug: string };

function parsePath(pathname: string): RouteView {
  if (pathname.startsWith('/developer')) return { kind: 'developer' };
  if (pathname.startsWith('/portal')) return { kind: 'portal' };
  if (pathname.startsWith('/schools/')) {
    const slug = pathname.replace('/schools/', '').split('/')[0];
    if (slug) return { kind: 'school_site', slug: decodeURIComponent(slug) };
  }
  return { kind: 'landing' };
}

export default function App() {
  const [route, setRoute] = useState<RouteView>(() => parsePath(window.location.pathname));
  const [devUser, setDevUser] = useState<AuthUser | null>(null);
  const [schoolUser, setSchoolUser] = useState<AuthUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(
    () => route.kind === 'developer' || route.kind === 'portal'
  );

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setRoute(parsePath(path));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    const onPop = () => setRoute(parsePath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Silently restore active session from HttpOnly rotating refresh cookie on page reload
  useEffect(() => {
    if (route.kind === 'developer' && !devUser) {
      setCheckingSession(true);
      tryRefreshSession('developer')
        .then((u) => {
          if (u) setDevUser(u);
        })
        .finally(() => setCheckingSession(false));
    } else if (route.kind === 'portal' && !schoolUser) {
      setCheckingSession(true);
      tryRefreshSession('school')
        .then((u) => {
          if (u) setSchoolUser(u);
        })
        .finally(() => setCheckingSession(false));
    } else {
      setCheckingSession(false);
    }
  }, [route.kind, devUser, schoolUser]);

  if (route.kind === 'developer') {
    if (checkingSession) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-slate-500">
          Restoring Developer session...
        </div>
      );
    }
    if (!devUser) {
      return <DeveloperAuth onAuthenticated={setDevUser} onBack={() => navigate('/')} />;
    }
    return (
      <DeveloperDashboard
        user={devUser}
        onLogout={() => {
          setDevUser(null);
          navigate('/');
        }}
        onOpenSchoolSite={(slug) => navigate(`/schools/${encodeURIComponent(slug)}`)}
      />
    );
  }

  if (route.kind === 'portal') {
    if (checkingSession) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-slate-500">
          Restoring School session...
        </div>
      );
    }
    if (!schoolUser) {
      return <SchoolPortalAuth onAuthenticated={setSchoolUser} onBack={() => navigate('/')} />;
    }
    return (
      <SchoolErpDashboard
        user={schoolUser}
        onLogout={() => {
          setSchoolUser(null);
          navigate('/');
        }}
        onOpenWebsite={(slug) => navigate(`/schools/${encodeURIComponent(slug)}`)}
      />
    );
  }

  if (route.kind === 'school_site') {
    return (
      <PublicSchoolSite
        slug={route.slug}
        onBack={() => navigate('/')}
        onOpenPortal={() => navigate('/portal')}
      />
    );
  }

  return (
    <PlatformLanding
      onOpenDeveloper={() => navigate('/developer')}
      onOpenSchoolPortal={() => navigate('/portal')}
      onOpenSchoolSite={(slug) => navigate(`/schools/${encodeURIComponent(slug)}`)}
    />
  );
}
