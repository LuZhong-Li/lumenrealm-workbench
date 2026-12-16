import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

const NavigateContext = createContext<(to: string) => void>(() => {});
const PathContext = createContext<string>('/');

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string) => {
    if (to !== window.location.pathname) window.history.pushState({}, '', to);
    setPath(to);
  }, []);

  return (
    <NavigateContext.Provider value={navigate}>
      <PathContext.Provider value={path}>{children}</PathContext.Provider>
    </NavigateContext.Provider>
  );
}

export function useNavigate(): (to: string) => void {
  return useContext(NavigateContext);
}

export function usePath(): string {
  return useContext(PathContext);
}
