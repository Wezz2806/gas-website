import { User } from '../types';
import { supabase, fetchCurrentAppUser, requireAppUser } from '../lib/supabase';
import { uploadToCloudinary, deleteFromCloudinary } from './storageService';
import { invalidateCache } from './cache';

const APP_USER_SELECT =
  'id, full_name, email, role, avatar_url, auth_provider, last_login, created_at, eco_points, streak';

function mapAuthErrorMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Email atau kata sandi salah.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Silakan cek kotak masuk Anda.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Email sudah terdaftar. Silakan masuk atau gunakan email lain.';
  }
  if (lower.includes('password should be at least')) {
    return 'Kata sandi harus terdiri dari minimal 6 karakter.';
  }
  if (lower.includes('token has expired') || lower.includes('invalid otp') || lower.includes('otp')) {
    return 'Kode OTP tidak valid atau sudah kedaluwarsa.';
  }
  if (lower.includes('rate limit') || lower.includes('security purposes')) {
    return 'Terlalu banyak percobaan. Silakan tunggu sebentar sebelum mencoba lagi.';
  }
  return message;
}

export const authService = {
  async checkSession(): Promise<User | null> {
    return fetchCurrentAppUser();
  },

  async login(email: string, password: string): Promise<{ user: User }> {
    invalidateCache('');
    const cleanEmail = email.trim().toLowerCase();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error || !data.user) {
      throw new Error(mapAuthErrorMessage(error?.message || 'Gagal masuk.'));
    }

    const appUser = await requireAppUser();

    // Best-effort update last_login timestamp
    void supabase
      .from('users')
      .update({ last_login: new Date().toISOString() })
      .eq('id', appUser.id);

    return { user: appUser };
  },

  async register(
    fullName: string,
    email: string,
    password: string,
    _role: 'student' | 'admin' = 'student'
  ): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();

    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: cleanName,
        },
      },
    });

    if (error) {
      throw new Error(mapAuthErrorMessage(error.message));
    }

    // Supabase returns empty identities when email already exists with signup enumeration protection
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Email sudah terdaftar. Silakan masuk menggunakan akun Anda.');
    }

    // Preserve RegisterPage UX (auto-redirect to login page cleanly if session was immediately issued)
    if (data.session) {
      await supabase.auth.signOut();
    }
  },

  async logout(): Promise<void> {
    invalidateCache('');
    const { error } = await supabase.auth.signOut();
    if (error) {
      throw new Error(error.message || 'Gagal keluar dari sesi.');
    }
  },

  async forgotPassword(email: string): Promise<string> {
    const cleanEmail = email.trim().toLowerCase();
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: window.location.origin,
    });
    if (error) {
      throw new Error(mapAuthErrorMessage(error.message));
    }
    return 'Tautan reset kata sandi telah dikirim ke email Anda.';
  },

  async updateRecoveredPassword(newPassword: string): Promise<string> {
    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      throw new Error(mapAuthErrorMessage(updateError.message));
    }

    invalidateCache('');
    await supabase.auth.signOut();
    return 'Kata sandi berhasil diperbarui. Silakan masuk kembali.';
  },

  async resetPassword(email: string, otp: string, newPassword: string): Promise<string> {
    const cleanEmail = email.trim().toLowerCase();
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: cleanEmail,
      token: otp.trim(),
      type: 'recovery',
    });

    if (verifyError) {
      throw new Error(mapAuthErrorMessage(verifyError.message));
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      throw new Error(mapAuthErrorMessage(updateError.message));
    }

    await supabase.auth.signOut();
    return 'Kata sandi berhasil diperbarui. Silakan masuk kembali.';
  },

  async updateProfile(formData: FormData): Promise<{ user: User }> {
    const current = await requireAppUser();

    const fullName = String(formData.get('full_name') || '').trim() || current.full_name;
    const newEmail = String(formData.get('email') || '').trim().toLowerCase() || current.email;
    const oldPassword = String(formData.get('old_password') || '');
    const newPassword = String(formData.get('new_password') || '');
    const avatarEntry = formData.get('avatar');
    const avatarFile = avatarEntry instanceof File && avatarEntry.size > 0 ? avatarEntry : null;
    const deleteAvatar = formData.get('delete_avatar') === '1';

    if (newPassword) {
      if (!oldPassword) {
        throw new Error('Password lama wajib diisi untuk mengubah password.');
      }
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: current.email,
        password: oldPassword,
      });
      if (verifyErr) {
        throw new Error('Password lama yang Anda masukkan salah.');
      }
      const { error: passErr } = await supabase.auth.updateUser({ password: newPassword });
      if (passErr) {
        throw new Error(mapAuthErrorMessage(passErr.message));
      }
    }

    if (newEmail && newEmail !== current.email.toLowerCase()) {
      const { error: emailErr } = await supabase.auth.updateUser({ email: newEmail });
      if (emailErr) {
        throw new Error(mapAuthErrorMessage(emailErr.message));
      }
    }

    const updatePayload: Record<string, unknown> = {
      full_name: fullName,
      email: newEmail,
    };

    if (avatarFile || deleteAvatar) {
      const { data: prevRow } = await supabase
        .from('users')
        .select('avatar_public_id')
        .eq('id', current.id)
        .maybeSingle();

      const oldPublicId = (prevRow as { avatar_public_id?: string | null } | null)?.avatar_public_id;

      if (avatarFile) {
        const uploaded = await uploadToCloudinary('avatar', avatarFile);
        updatePayload.avatar_url = uploaded.secureUrl;
        updatePayload.avatar_public_id = uploaded.publicId;
      } else {
        updatePayload.avatar_url = null;
        updatePayload.avatar_public_id = null;
      }

      if (oldPublicId) {
        void deleteFromCloudinary(oldPublicId, 'image');
      }
    }

    const { data: updatedUser, error: updErr } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', current.id)
      .select(APP_USER_SELECT)
      .single();

    if (updErr || !updatedUser) {
      throw new Error(updErr?.message || 'Gagal memperbarui profil.');
    }

    return { user: updatedUser as User };
  },
};
