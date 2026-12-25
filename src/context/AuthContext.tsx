import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '../types';
import { authService } from '../services/authService';
import { supabase, fetchCurrentAppUser } from '../lib/supabase';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isPasswordRecovery: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (fullName: string, email: string, password: string, role?: 'student' | 'admin') => Promise<void>;
  logout: () => Promise<void>;
  updateUserProfile: (formData: FormData) => Promise<void>;
  completePasswordRecovery: () => void;
  cancelPasswordRecovery: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function hasRecoveryHash(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash || '';
  return hash.includes('type=recovery') && !hash.includes('error=');
}

function clearAuthUrlParams(): void {
  if (typeof window === 'undefined') return;
  if (window.location.hash || window.location.search.includes('code=')) {
    window.history.replaceState(null, '', window.location.pathname);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => hasRecoveryHash());

  useEffect(() => {
    let active = true;

    authService
      .checkSession()
      .then((sessionUser) => {
        if (active) setUser(sessionUser);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        clearAuthUrlParams();
        setUser(null);
        setIsPasswordRecovery(false);
      } else if (event === 'TOKEN_REFRESHED') {
        void fetchCurrentAppUser().then((u) => {
          if (active && u) setUser(u);
        });
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string) => {
    const response = await authService.login(email, password);
    setIsPasswordRecovery(false);
    setUser(response.user);
  };

  const register = async (
    fullName: string,
    email: string,
    password: string,
    role: 'student' | 'admin' = 'student'
  ) => {
    await authService.register(fullName, email, password, role);
  };

  const logout = async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setIsPasswordRecovery(false);
    }
  };

  const updateUserProfile = async (formData: FormData) => {
    const response = await authService.updateProfile(formData);
    setUser(response.user);
  };

  const completePasswordRecovery = () => {
    clearAuthUrlParams();
    setIsPasswordRecovery(false);
    setUser(null);
  };

  const cancelPasswordRecovery = async () => {
    try {
      await supabase.auth.signOut();
    } finally {
      clearAuthUrlParams();
      setIsPasswordRecovery(false);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        isPasswordRecovery,
        login,
        register,
        logout,
        updateUserProfile,
        completePasswordRecovery,
        cancelPasswordRecovery,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth harus digunakan di dalam komponen AuthProvider');
  }
  return context;
}
