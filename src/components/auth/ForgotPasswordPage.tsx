import React, { useState, useEffect } from 'react';
import { Mail, Lock, Eye, EyeOff, ArrowLeft, RefreshCw, AlertCircle, CheckCircle, ShieldAlert } from 'lucide-react';
import { AuthPage } from '../../types';

interface ForgotPasswordPageProps {
  onNavigate: (page: AuthPage) => void;
  onForgotPassword: (email: string) => Promise<void>;
  onUpdatePassword: (newPass: string) => Promise<void>;
  initialStep?: 'email' | 'reset';
  onCancelRecovery?: () => Promise<void> | void;
}

type Step = 'email' | 'sent' | 'reset';

export default function ForgotPasswordPage({
  onNavigate,
  onForgotPassword,
  onUpdatePassword,
  initialStep = 'email',
  onCancelRecovery,
}: ForgotPasswordPageProps) {
  const [step, setStep] = useState<Step>(initialStep);
  const [email, setEmail] = useState('');

  // Countdown state untuk kirim ulang tautan
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);

  // Reset Password Step States
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status States
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setStep(initialStep);
  }, [initialStep]);

  useEffect(() => {
    if (step !== 'sent' || timer === 0) return;

    const interval = setInterval(() => {
      setTimer((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setCanResend(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [step, timer]);

  const handleBackToLogin = async () => {
    if (step === 'reset' && onCancelRecovery) {
      await onCancelRecovery();
    }
    onNavigate('login');
  };

  // Step 1: Kirim tautan reset password
  const handleSendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Email wajib diisi.');
      return;
    }
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      await onForgotPassword(email);
      setSuccess('Tautan pengaturan ulang kata sandi telah dikirim ke email Anda.');
      setStep('sent');
      setTimer(60);
      setCanResend(false);
    } catch (err: any) {
      setError(err.message || 'Gagal mengirim tautan reset kata sandi. Periksa kembali email Anda.');
    } finally {
      setLoading(false);
    }
  };

  // Kirim ulang tautan
  const handleResendLink = async () => {
    if (!canResend || !email.trim()) return;
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      await onForgotPassword(email);
      setSuccess('Tautan reset kata sandi baru telah dikirim ulang ke email Anda.');
      setTimer(60);
      setCanResend(false);
    } catch (err: any) {
      setError(err.message || 'Gagal mengirim ulang tautan reset kata sandi.');
    } finally {
      setLoading(false);
    }
  };

  // Step 3: Simpan kata sandi baru setelah klik tautan email (PASSWORD_RECOVERY)
  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (newPassword.length < 8) {
      setError('Sandi baru harus minimal 8 karakter.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Konfirmasi sandi tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      await onUpdatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setError(err.message || 'Gagal mengatur ulang sandi. Tautan mungkin sudah kedaluwarsa, silakan ulangi permintaan.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <button
        type="button"
        onClick={handleBackToLogin}
        className="flex items-center gap-1.5 text-xs font-bold text-[#154212] hover:text-[#276e23] transition-all cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Kembali ke halaman masuk</span>
      </button>

      <div className="space-y-1">
        <h3 className="text-2xl font-display font-extrabold text-[#1a1c1c]">
          {step === 'reset' ? 'Atur Ulang Kata Sandi' : 'Lupa Kata Sandi'}
        </h3>

        {step === 'email' && (
          <p className="text-xs text-[#42493e] font-medium leading-relaxed">
            Masukkan alamat email terdaftar Anda. Kami akan mengirimkan tautan untuk mengatur ulang kata sandi.
          </p>
        )}

        {step === 'sent' && (
          <p className="text-xs text-[#42493e] font-medium leading-relaxed">
            Kami telah mengirim tautan reset kata sandi ke <span className="font-bold text-[#1a1c1c]">{email}</span>. Silakan cek kotak masuk atau folder spam, lalu klik tautan tersebut untuk membuat kata sandi baru.
          </p>
        )}

        {step === 'reset' && (
          <p className="text-xs text-[#42493e] font-medium leading-relaxed">
            Tautan pemulihan terverifikasi. Masukkan kata sandi baru untuk mengamankan akun Anda kembali.
          </p>
        )}
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-3 text-red-700 text-xs font-semibold animate-in shake duration-300">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
          <p className="leading-relaxed">{error}</p>
        </div>
      )}

      {success && (
        <div className="p-4 bg-emerald-50 border border-emerald-250 rounded-2xl flex items-start gap-3 text-emerald-800 text-xs font-semibold animate-in fade-in duration-300">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
          <p className="leading-relaxed">{success}</p>
        </div>
      )}

      {step === 'email' && (
        <form onSubmit={handleSendLink} className="space-y-4">
          <div className="space-y-1">
            <label className="block text-[10px] font-bold text-[#42493e] uppercase tracking-wider">Alamat Email Terdaftar</label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-gray-400">
                <Mail className="w-4 h-4" />
              </span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-[#f3f3f4] border border-[#c2c9bb] focus:border-[#154212] focus:bg-white text-xs text-[#1a1c1c] rounded-xl pl-10 pr-4 py-3 focus:outline-none transition-all duration-200"
                placeholder="nama@sekolah.sch.id"
                required
                disabled={loading}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-3 bg-[#154212] hover:bg-[#276e23] disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-lg transition-all duration-200 cursor-pointer"
          >
            {loading ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <>
                <Mail className="w-4 h-4" />
                <span>Kirim Tautan Reset Sandi</span>
              </>
            )}
          </button>
        </form>
      )}

      {step === 'sent' && (
        <div className="space-y-4">
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl text-xs text-emerald-900 leading-relaxed">
            Buka email dari <strong>Supabase Auth</strong> lalu klik tombol <strong>Reset password</strong>. Anda akan diarahkan kembali ke halaman ini untuk mengetik kata sandi baru.
          </div>

          <div className="text-center pt-1 space-y-2">
            {canResend ? (
              <button
                type="button"
                onClick={handleResendLink}
                disabled={loading}
                className="text-xs font-bold text-[#154212] hover:underline flex items-center justify-center gap-1.5 mx-auto cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Kirim Ulang Tautan Reset</span>
              </button>
            ) : (
              <span className="text-xs text-gray-400 font-medium">
                Kirim ulang tautan dalam <strong className="text-emerald-700 font-bold">{timer}s</strong>
              </span>
            )}
          </div>
        </div>
      )}

      {step === 'reset' && (
        <form onSubmit={handleUpdatePassword} className="space-y-4">
          <div className="space-y-1">
            <label className="block text-[10px] font-bold text-[#42493e] uppercase tracking-wider">Kata Sandi Baru</label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-gray-400">
                <Lock className="w-4 h-4" />
              </span>
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full bg-[#f3f3f4] border border-[#c2c9bb] focus:border-[#154212] focus:bg-white text-xs text-[#1a1c1c] rounded-xl pl-10 pr-10 py-3 focus:outline-none transition-all duration-200"
                placeholder="••••••••"
                required
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[10px] font-bold text-[#42493e] uppercase tracking-wider">Konfirmasi Kata Sandi Baru</label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-gray-400">
                <Lock className="w-4 h-4" />
              </span>
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full bg-[#f3f3f4] border border-[#c2c9bb] focus:border-[#154212] focus:bg-white text-xs text-[#1a1c1c] rounded-xl pl-10 pr-10 py-3 focus:outline-none transition-all duration-200"
                placeholder="••••••••"
                required
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-3 bg-[#154212] hover:bg-[#276e23] disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-lg transition-all duration-200 cursor-pointer"
          >
            {loading ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" />
                <span>Simpan Sandi Baru</span>
              </>
            )}
          </button>
        </form>
      )}

      <div className="p-3 bg-gray-50 border border-gray-150 rounded-2xl flex items-start gap-2.5 text-gray-500 text-[10px] leading-relaxed">
        <ShieldAlert className="w-4 h-4 text-[#154212] shrink-0 mt-0.5" />
        <p>
          Demi menjaga keamanan akun Anda, pastikan sandi baru Anda unik, kuat (minimal 8 karakter kombinasi huruf dan angka), serta tidak mudah ditebak orang lain.
        </p>
      </div>
    </div>
  );
}
