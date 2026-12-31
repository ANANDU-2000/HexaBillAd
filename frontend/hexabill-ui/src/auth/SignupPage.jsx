import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { Input, Select } from '../components/Form'
import { LoadingButton } from '../components/Loading'
import toast from 'react-hot-toast'
import api from '../services/api'
import { CheckCircle, AlertCircle, ArrowRight, ArrowLeft, Building2, User, Eye, EyeOff } from 'lucide-react'
import Logo from '../components/Logo'

const SignupPage = () => {
  const navigate = useNavigate()
  const { login } = useAuth()
  const [loading, setLoading] = useState(false)
  const [step, setStep] = useState(1) // 1: Account, 2: Company, 3: Success
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    companyName: '',
    phone: '',
    country: 'AE',
    currency: 'AED',
    vatNumber: ''
  })
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [signupResult, setSignupResult] = useState(null)

  const validateStep1 = () => {
    const newErrors = {}
    if (!formData.name.trim()) newErrors.name = 'Name is required'
    if (!formData.email.trim()) newErrors.email = 'Email is required'
    else if (!/\S+@\S+\.\S+/.test(formData.email)) newErrors.email = 'Invalid email format'
    if (!formData.password) newErrors.password = 'Password is required'
    else if (formData.password.length < 6) newErrors.password = 'Password must be at least 6 characters'
    if (formData.password !== formData.confirmPassword) newErrors.confirmPassword = 'Passwords do not match'

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const validateStep2 = () => {
    const newErrors = {}
    if (!formData.companyName.trim()) newErrors.companyName = 'Company name is required'

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    if (step === 1) {
      if (!validateStep1()) return
      setStep(2)
      return
    }

    if (step === 2) {
      if (!validateStep2()) return
    }

    try {
      setLoading(true)
      setSubmitError('')
      const response = await api.post('/auth/signup', {
        name: formData.name,
        email: formData.email,
        password: formData.password,
        companyName: formData.companyName,
        phone: formData.phone || null,
        country: formData.country,
        currency: formData.currency,
        vatNumber: formData.vatNumber || null
      })

      if (response.data.success) {
        setSignupResult(response.data.data)
        setStep(3)
        toast.success('Account created successfully!', { id: 'signup-status' })
      } else {
        const msg = response.data.message || 'Signup failed'
        setSubmitError(msg)
        toast.error(msg, { id: 'signup-status' })
      }
    } catch (error) {
      const status = error.response?.status
      const errorMessage = error.response?.data?.message || (status === 404
        ? 'Public signup is currently disabled. Contact HexaBill support to open a workspace.'
        : 'Signup failed. Please try again.')
      setSubmitError(errorMessage)
      if (!error?._handledByInterceptor) {
        toast.error(errorMessage, { id: 'signup-status' })
      }
      if (error.response?.data?.errors) {
        setErrors(error.response.data.errors.reduce((acc, err) => {
          acc[Object.keys(acc).length] = err
          return acc
        }, {}))
      }
    } finally {
      setLoading(false)
    }
  }

  const handleLoginAfterSignup = async () => {
    try {
      const loginResult = await login({
        email: formData.email,
        password: formData.password,
        rememberMe: false
      })

      if (loginResult.success) {
        navigate('/onboarding')
      } else {
        navigate('/login')
      }
    } catch (error) {
      console.error('Login error:', error)
      navigate('/login')
    }
  }

  if (step === 3) {
    return (
      <div className="hb-clarity-bg min-h-screen flex items-center justify-center p-4">
        <div className="max-w-[440px] w-full rounded-[28px] bg-white p-8 text-center shadow-[0_0_0_0.5px_rgba(0,0,0,0.05),0_24px_60px_-20px_rgba(0,0,0,0.18)]">
          <CheckCircle className="h-8 w-8 text-success-fg mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-neutral-900 mb-2">Account created</h2>
          <p className="text-sm text-neutral-600 mb-6">
            {formData.companyName} is ready. Sign in to open the workspace.
          </p>
          <button
            type="button"
            onClick={handleLoginAfterSignup}
            className="w-full min-h-12 bg-primary-600 text-white rounded-full hover:bg-primary-700 text-base font-semibold"
          >
            Sign in
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="hb-clarity-bg min-h-screen flex items-center justify-center px-4 py-8">
      <div className="max-w-[440px] w-full rounded-[28px] bg-white p-7 shadow-[0_0_0_0.5px_rgba(0,0,0,0.05),0_24px_60px_-20px_rgba(0,0,0,0.18)] md:p-10">
        <div className="text-center mb-8">
          <div className="mx-auto flex justify-center mb-4">
            <Logo size="large" showText={true} />
          </div>
          <h1 className="text-xl font-semibold text-neutral-900">Create your account</h1>
          <p className="mt-2 text-neutral-600">
            {step === 1 ? 'Start with your personal details' : 'Tell us about your business'}
          </p>
        </div>

        {/* Stepper */}
        <div className="flex items-center justify-center space-x-4 mb-8">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold ${step >= 1 ? 'bg-primary-600 text-white' : 'bg-neutral-200 text-neutral-500'}`}>1</div>
          <div className={`w-12 h-0.5 ${step >= 2 ? 'bg-primary-600' : 'bg-neutral-200'}`}></div>
          <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold ${step >= 2 ? 'bg-primary-600 text-white' : 'bg-neutral-200 text-neutral-500'}`}>2</div>
        </div>

        <div className="pt-2">
          <form onSubmit={handleSubmit} className="space-y-5">
            {step === 1 && (
              <>
                <Input
                  label="Full Name"
                  placeholder="John Doe"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  error={errors.name}
                  required
                  icon={<User className="h-5 w-5 text-slate-500" />}
                />
                <Input
                  label="Email Address"
                  type="email"
                  placeholder="john@example.com"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  error={errors.email}
                  required
                />
                <div className="relative">
                  <Input
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Min. 6 characters"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    error={errors.password}
                    required
                    className="pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-[34px] flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-800"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  </button>
                </div>
                <div className="relative">
                  <Input
                    label="Confirm Password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    placeholder="Repeat your password"
                    value={formData.confirmPassword}
                    onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                    error={errors.confirmPassword}
                    required
                    className="pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2 top-[34px] flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-800"
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  </button>
                </div>
              </>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <Input
                  label="Legal Company Name"
                  placeholder="Acme Trading LLC"
                  value={formData.companyName}
                  onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                  error={errors.companyName}
                  required
                  icon={<Building2 className="h-5 w-5 text-slate-500" />}
                />
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Phone"
                    type="tel"
                    placeholder="+971..."
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  />
                  <Input
                    label="VAT (TRN)"
                    placeholder="Optional"
                    value={formData.vatNumber}
                    onChange={(e) => setFormData({ ...formData, vatNumber: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Select
                    label="Country"
                    value={formData.country}
                    onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                  >
                    <option value="AE">UAE</option>
                    <option value="SA">Saudi Arabia</option>
                    <option value="KW">Kuwait</option>
                    <option value="QA">Qatar</option>
                    <option value="BH">Bahrain</option>
                    <option value="OM">Oman</option>
                  </Select>
                  <Select
                    label="Currency"
                    value={formData.currency}
                    onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                  >
                    <option value="AED">AED</option>
                    <option value="SAR">SAR</option>
                    <option value="KWD">KWD</option>
                    <option value="QAR">QAR</option>
                    <option value="BHD">BHD</option>
                    <option value="OMR">OMR</option>
                  </Select>
                </div>
              </div>
            )}

            {submitError && (
              <div role="alert" className="flex items-start gap-2.5 rounded-2xl bg-error-bg px-4 py-3 text-sm text-error-fg">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 gap-4">
              {step === 2 ? (
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex-1 min-h-12 px-3 rounded-full bg-[rgba(118,118,128,0.12)] text-sm font-semibold text-neutral-900 hover:bg-[rgba(118,118,128,0.2)] flex items-center justify-center"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back</span>
                </button>
              ) : <div></div>}

              <LoadingButton
                type="submit"
                loading={loading}
                className="flex-[2] min-h-12 bg-primary-600 text-white px-4 rounded-full hover:bg-primary-700 text-base font-semibold flex items-center justify-center"
              >
                <span>{step === 1 ? 'Continue' : 'Create account'}</span>
                {step === 1 && <ArrowRight className="h-5 w-5" />}
              </LoadingButton>
            </div>
          </form>

          <div className="mt-8 text-center pt-8 border-t border-neutral-100">
            <p className="text-sm text-neutral-600 font-medium">
              Already have an account?{' '}
              <Link to="/login" className="text-primary-700">
                Sign in here
              </Link>
            </p>
          </div>
        </div>

        <p className="mt-8 text-center text-xs text-slate-500 max-w-xs mx-auto">
          By creating an account, you agree to our{' '}
          <Link to="/terms" className="hover:text-neutral-600 underline">Terms</Link>
          {' '}and{' '}
          <Link to="/privacy" className="hover:text-neutral-600 underline">Privacy Policy</Link>
        </p>
      </div>
    </div>
  )
}

export default SignupPage
