import { useState, useEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import {
  User,
  Mail,
  Phone,
  Shield,
  Save,
  Lock,
  CheckCircle,
  AlertCircle,
  Camera,
  Globe
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useBranding } from '../../tenant/TenantBrandingContext'
import Modal from '../../components/Modal'
import { LoadingCard } from '../../components/Loading'
import { authAPI } from '../../services'
import toast from 'react-hot-toast'

import { getApiBaseUrlNoSuffix } from '../../services/apiConfig'
const getUploadsUrl = (path) => (path ? `${getApiBaseUrlNoSuffix()}/uploads/${path}` : null)

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' }
]

const ProfilePage = () => {
  const { user: currentUser, updateUser } = useAuth()
  const { companyName } = useBranding()
  const [loading, setLoading] = useState(false)
  const [profile, setProfile] = useState(null)
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const fileInputRef = useRef(null)

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors }
  } = useForm()

  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    reset: resetPassword,
    watch: watchPassword,
    formState: { errors: errorsPassword }
  } = useForm()

  const newPassword = watchPassword('newPassword')

  useEffect(() => {
    loadProfile()
  }, [])

  // Apply language preference to document (RTL for Arabic)
  useEffect(() => {
    const lang = profile?.languagePreference || localStorage.getItem('hexabill_lang') || 'en'
    document.documentElement.lang = lang === 'ar' ? 'ar' : 'en'
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  }, [profile?.languagePreference])

  const loadProfile = async () => {
    try {
      setLoading(true)
      const response = await authAPI.getProfile()
      if (response?.success && response?.data) {
        const data = response.data
        setProfile(data)
        setValue('name', data.name)
        setValue('phone', data.phone || '')
        setValue('languagePreference', data.languagePreference || 'en')
      } else {
        toast.error('Failed to load profile')
      }
    } catch (error) {
      console.error('Error loading profile:', error)
      toast.error('Failed to load profile')
    } finally {
      setLoading(false)
    }
  }

  const handleUpdateProfile = async (data) => {
    try {
      setLoading(true)
      const payload = { name: data.name, phone: data.phone || '', languagePreference: data.languagePreference || 'en' }
      const response = await authAPI.updateProfile(payload)
      if (response?.success && response?.data) {
        setProfile(response.data)
        if (updateUser) {
          updateUser({ ...currentUser, name: response.data.name })
        }
        localStorage.setItem('hexabill_lang', response.data.languagePreference || 'en')
        toast.success('Profile updated successfully!')
      } else {
        toast.error(response?.message || 'Failed to update profile')
      }
    } catch (error) {
      console.error('Error updating profile:', error)
      toast.error(error?.response?.data?.message || 'Failed to update profile')
    } finally {
      setLoading(false)
    }
  }

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
    if (!allowed.includes(file.type)) {
      toast.error('Please choose a JPEG, PNG, GIF or WebP image')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Image must be under 2MB')
      return
    }
    try {
      setUploadingPhoto(true)
      const response = await authAPI.uploadProfilePhoto(file)
      if (response?.success && response?.data) {
        setProfile(response.data)
        toast.success('Profile photo updated')
      } else {
        toast.error(response?.message || 'Failed to upload photo')
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed to upload photo')
    } finally {
      setUploadingPhoto(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleChangePasswordSubmit = async (data) => {
    if (data.newPassword !== data.confirmPassword) {
      toast.error('New password and confirm password do not match')
      return
    }
    try {
      setLoading(true)
      const result = await authAPI.changePassword({ currentPassword: data.currentPassword, newPassword: data.newPassword })
      if (result?.success) {
        toast.success('Password changed successfully!')
        setShowPasswordModal(false)
        resetPassword()
      } else {
        toast.error(result?.message || 'Failed to change password')
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed to change password')
    } finally {
      setLoading(false)
    }
  }

  const getPasswordStrength = (p) => {
    if (!p || p.length < 6) return 0
    let s = 0
    if (p.length >= 8) s++
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++
    if (/\d/.test(p)) s++
    if (/[^a-zA-Z0-9]/.test(p)) s++
    if (p.length >= 12) s++
    return Math.min(5, s)
  }

  if (loading && !profile) {
    return <LoadingCard message="Loading profile..." />
  }

  const role = profile?.role || currentUser?.role
  const roleChipClass = role === 'Owner' ? 'bg-warning-bg text-warning-fg' : role === 'Admin' ? 'bg-primary-100 text-primary-800' : 'bg-slate-100 text-slate-700'
  const photoUrl = getUploadsUrl(profile?.profilePhotoUrl)

  return (
    <div className="min-h-0">
      <div className="py-2 w-full">
        <div data-page-header className="mb-6 sm:mb-8">
          <h1 data-keep-size className="text-[22px] font-bold leading-7 tracking-[-0.02em] text-text-primary md:text-[28px] md:leading-[34px] md:tracking-[-0.022em]">My Profile</h1>
          <p className="mt-0.5 text-[15px] text-neutral-500">Account details and security</p>
        </div>

        <div className="bg-white rounded-2xl shadow-card overflow-hidden mb-6 lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
          <div className="px-5 py-6 sm:px-6 sm:py-7 border-b border-black/[0.06] lg:border-b-0 lg:border-r lg:flex lg:flex-col lg:items-center lg:justify-center lg:py-10 lg:text-center">
            <div className="flex items-center gap-4 lg:flex-col">
              <div className="relative flex-shrink-0">
                <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-full bg-neutral-100 text-neutral-500 flex items-center justify-center overflow-hidden border-2 border-white shadow-sm">
                  {photoUrl ? (
                    <img src={photoUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <User className="h-8 w-8 sm:h-10 sm:w-10" />
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  className="hidden"
                  onChange={handlePhotoChange}
                  disabled={uploadingPhoto}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPhoto}
                  className="absolute bottom-0 right-0 p-1.5 rounded-full bg-primary-600 text-white hover:bg-primary-700 border-2 border-white shadow transition disabled:opacity-50"
                  title="Change photo"
                >
                  <Camera className="h-4 w-4" />
                </button>
              </div>
              <div className="min-w-0 flex-1 lg:w-full">
                <h2 title={profile?.name || currentUser?.name} className="text-lg sm:text-xl font-semibold tracking-tight text-neutral-900 truncate lg:whitespace-normal lg:break-words lg:text-[17px]">{profile?.name || currentUser?.name}</h2>
                <p className="text-neutral-600 text-sm truncate mt-0.5 lg:whitespace-normal lg:break-all">{profile?.email || currentUser?.email}</p>
                <span className={`inline-flex items-center gap-1 mt-2 px-2.5 py-1 rounded-full text-xs font-medium ${roleChipClass}`}>
                  <Shield className="h-3.5 w-3.5" />
                  {role || 'User'}
                </span>
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmit(handleUpdateProfile)} className="p-5 sm:p-6 grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-neutral-700 mb-1.5">
                <Mail className="h-4 w-4 text-neutral-500" />
                Email
              </label>
              <input aria-label="Email"
                type="email"
                value={profile?.email || currentUser?.email || ''}
                readOnly
                className="w-full px-3 py-2.5 text-sm border border-neutral-200 rounded-lg bg-neutral-50 text-neutral-600 cursor-not-allowed"
              />
              <p className="text-xs text-warning-fg mt-1">
                Email cannot be changed here. If you need a new email, ask your admin to update or recreate your account.
              </p>
            </div>
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-neutral-700 mb-1.5">
                <User className="h-4 w-4 text-neutral-500" />
                Name
              </label>
              <input
                type="text"
                aria-label="Full name"
                {...register('name', { required: 'Name is required' })}
                className="w-full px-3 py-2.5 text-sm border border-neutral-200 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
              {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name.message}</p>}
            </div>
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-neutral-700 mb-1.5">
                <Phone className="h-4 w-4 text-neutral-500" />
                Phone
              </label>
              <input
                type="text"
                aria-label="Phone"
                {...register('phone')}
                className="w-full px-3 py-2.5 text-sm border border-neutral-200 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-neutral-700 mb-1.5">
                <Globe className="h-4 w-4 text-neutral-500" />
                Language / اللغة
              </label>
              <select
                aria-label="Language"
                {...register('languagePreference')}
                className="w-full px-3 py-2.5 text-sm border border-neutral-200 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              >
                {LANGUAGES.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <p className="text-xs text-neutral-500 mt-1">Interface language (English / Arabic). Targets Arabic-speaking markets.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 pt-2 md:col-span-2">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-semibold bg-primary-600 text-white rounded-full hover:bg-primary-700 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {loading ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                onClick={() => setShowPasswordModal(true)}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-medium bg-[rgba(118,118,128,0.12)] border-0 rounded-full text-neutral-900 hover:bg-[rgba(118,118,128,0.2)]"
              >
                <Lock className="h-4 w-4" />
                Change password
              </button>
            </div>
          </form>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <div className="bg-white rounded-lg border border-neutral-200 shadow-sm p-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-emerald-100 flex items-center justify-center flex-shrink-0">
              <CheckCircle className="h-5 w-5 text-success-fg" />
            </div>
            <div>
              <p className="text-xs font-medium text-neutral-500 ">Status</p>
              <p className="text-sm font-semibold text-neutral-900">Active</p>
            </div>
          </div>
          <div className="bg-white rounded-lg border border-neutral-200 shadow-sm p-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-primary-100 flex items-center justify-center flex-shrink-0">
              <User className="h-5 w-5 text-primary-600" />
            </div>
            <div>
              <p className="text-xs font-medium text-neutral-500 ">Account</p>
              <p className="text-sm font-semibold text-neutral-900">{companyName || currentUser?.name || 'Your account'}</p>
            </div>
          </div>
        </div>

      </div>

      <Modal
        isOpen={showPasswordModal}
        onClose={() => { setShowPasswordModal(false); resetPassword() }}
        title="Change Password"
      >
        <form onSubmit={handleSubmitPassword(handleChangePasswordSubmit)} className="space-y-4">
          <div className="bg-primary-50 border border-primary-200 rounded-lg p-4">
            <p className="text-sm text-neutral-700 flex items-center">
              <AlertCircle className="h-4 w-4 mr-2 text-primary-600 flex-shrink-0" />
              Use at least 8 characters with upper and lower case and a number. Avoid common passwords.
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Current Password *</label>
            <input aria-label="Current Password"
              type="password"
              {...registerPassword('currentPassword', { required: 'Current password is required' })}
              className="w-full px-4 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
            {errorsPassword.currentPassword && <p className="text-red-500 text-xs mt-1">{errorsPassword.currentPassword.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">New Password *</label>
            <input aria-label="New Password"
              type="password"
              {...registerPassword('newPassword', {
                required: 'New password is required',
                minLength: { value: 8, message: 'At least 8 characters' },
                validate: (v) => {
                  if (!v) return true
                  const weak = ['123456', '12345678', '1234', 'password', 'qwerty', 'abc123', 'admin', 'letmein']
                  if (weak.some(w => v.toLowerCase().includes(w))) return 'Avoid common passwords'
                  if (!/[a-z]/.test(v) || !/[A-Z]/.test(v)) return 'Use both upper and lower case'
                  if (!/\d/.test(v)) return 'Include at least one number'
                  return true
                }
              })}
              className="w-full px-4 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
            {errorsPassword.newPassword && <p className="text-red-500 text-xs mt-1">{errorsPassword.newPassword.message}</p>}
            {newPassword && (
              <div className="mt-1 flex gap-0.5">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className={`h-1 flex-1 rounded ${getPasswordStrength(newPassword) >= i ? 'bg-green-500' : 'bg-neutral-200'}`}
                  />
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Confirm New Password *</label>
            <input aria-label="Confirm New Password"
              type="password"
              {...registerPassword('confirmPassword', { required: 'Please confirm your new password' })}
              className="w-full px-4 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
            {errorsPassword.confirmPassword && <p className="text-red-500 text-xs mt-1">{errorsPassword.confirmPassword.message}</p>}
          </div>

          <div className="flex justify-end space-x-3 pt-4">
            <button
              type="button"
              onClick={() => { setShowPasswordModal(false); resetPassword() }}
              className="px-4 py-2 border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition"
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-success hover:bg-green-700 text-white rounded-lg transition"
              disabled={loading}
            >
              {loading ? 'Changing...' : 'Change Password'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export default ProfilePage
