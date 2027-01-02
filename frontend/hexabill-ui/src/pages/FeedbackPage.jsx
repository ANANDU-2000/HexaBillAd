import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Send, Star, MessageSquare, Bug, Lightbulb, Heart } from 'lucide-react'
// Layout removed - can be used by both tenant and SuperAdmin
import { Input } from '../components/Form'
import { LoadingButton } from '../components/Loading'
import { showToast } from '../utils/toast'
import { useAuth } from '../hooks/useAuth'
import { useBranding } from '../tenant/TenantBrandingContext'

const FeedbackPage = () => {
  const { user } = useAuth()
  const { companyName } = useBranding()
  const [rating, setRating] = useState(0)
  const [feedbackType, setFeedbackType] = useState('general')
  const [loading, setLoading] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset
  } = useForm()

  const feedbackTypes = [
    { id: 'general', label: 'General', icon: <MessageSquare className="h-5 w-5" /> },
    { id: 'bug', label: 'Something is broken', icon: <Bug className="h-5 w-5" /> },
    { id: 'feature', label: 'An idea', icon: <Lightbulb className="h-5 w-5" /> },
    { id: 'praise', label: 'Praise', icon: <Heart className="h-5 w-5" /> }
  ]

  const onSubmit = async (data) => {
    if (rating === 0 && feedbackType !== 'bug') {
      showToast.error('Please provide a rating')
      return
    }

    setLoading(true)
    try {
      // TODO: Implement API call to submit feedback
      // await api.post('/feedback', { ...data, rating, type: feedbackType, userId: user?.id })
      
      // Simulate API call
      await new Promise(resolve => setTimeout(resolve, 1000))
      
      showToast.success('Thank you for your feedback! We appreciate your input.')
      reset()
      setRating(0)
      setFeedbackType('general')
    } catch (error) {
      showToast.error('Failed to submit feedback. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="pb-8">
      <div className="w-full max-w-3xl space-y-4">
        <header data-page-header>
          <h1 className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary">Send Feedback</h1>
          <p className="mt-0.5 text-[15px] text-neutral-500">Tell us what works, what is broken or what you would like next.</p>
        </header>

        {/* Feedback Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-5 rounded-2xl bg-white p-5 shadow-card sm:grid-cols-2 sm:p-6 sm:[&>*]:col-span-2">
          {/* Feedback Type */}
          <div>
            <p id="fb-type" className="mb-2 block text-sm font-medium text-neutral-700">What is it about?</p>
            <div role="radiogroup" aria-labelledby="fb-type" className="flex flex-wrap gap-2">
              {feedbackTypes.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  role="radio"
                  aria-checked={feedbackType === type.id}
                  onClick={() => setFeedbackType(type.id)}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-[14px] font-medium transition-colors duration-150 [&_svg]:h-4 [&_svg]:w-4 ${feedbackType === type.id ? 'bg-neutral-900 text-white' : 'bg-[rgba(118,118,128,0.12)] text-neutral-800 hover:bg-[rgba(118,118,128,0.2)]'}`}
                >
                  {type.icon}
                  {type.label}
                </button>
              ))}
            </div>
          </div>

          {/* Rating (skip for bug reports) */}
          {feedbackType !== 'bug' && (
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-3">
                How would you rate your experience?
              </label>
              <div className="flex items-center space-x-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    aria-label={`${star} star${star > 1 ? 's' : ''}`}
                    aria-pressed={rating >= star}
                    className={`p-2 rounded transition ${
 rating >= star
 ? 'text-yellow-400 hover:text-yellow-500'
                        : 'text-slate-500 hover:text-slate-500'
                    }`}
                  >
                    <Star className="h-6 w-6 fill-current" />
                  </button>
                ))}
                {rating > 0 && (
                  <span className="ml-3 text-sm text-neutral-600">
                    {rating === 5 ? 'Excellent!' : rating === 4 ? 'Good' : rating === 3 ? 'Average' : rating === 2 ? 'Below Average' : 'Poor'}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Subject */}
          <div className="sm:!col-span-1">
            <Input
              label="Subject"
              placeholder="Brief summary of your feedback"
              required
              error={errors.subject?.message}
              {...register('subject', {
                required: 'Subject is required',
                minLength: { value: 5, message: 'Subject must be at least 5 characters' }
              })}
            />
          </div>

          {/* Contact Info (optional) */}
          <div className="sm:!col-span-1">
            <Input
              label="Email (optional)"
              type="email"
              placeholder={user?.email || "your@email.com"}
              defaultValue={user?.email || ''}
              error={errors.email?.message}
              {...register('email', {
                pattern: {
                  value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
                  message: 'Invalid email address'
                }
              })}
            />
            <p className="mt-1 text-xs text-neutral-500">
              We'll only use this to follow up if needed
            </p>
          </div>

          {/* Message */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-2">
              Details <span className="text-error-fg">*</span>
            </label>
            <textarea
              rows={6}
              className="w-full rounded-xl border-0 bg-[rgba(118,118,128,0.12)] px-3 py-2 text-[16px] focus:outline-none focus:ring-2 focus:ring-primary-500/40"
              placeholder="Please provide detailed feedback..."
              {...register('message', {
                required: 'Message is required',
                minLength: { value: 10, message: 'Message must be at least 10 characters' }
              })}
            />
            {errors.message && (
              <p className="mt-1 text-sm text-error-fg">{errors.message.message}</p>
            )}
          </div>

          {/* Submit Button */}
          <div className="flex justify-end">
            <LoadingButton
              type="submit"
              loading={loading}
              className="bg-primary-600 hover:bg-primary-700 text-white"
            >
              <Send className="h-4 w-4 mr-2" />
              Submit feedback
            </LoadingButton>
          </div>
        </form>

        {/* Thank You Message */}
        <div className="rounded-2xl bg-white p-4 shadow-card">
          <p className="text-sm text-neutral-600">
            <strong>Thank you for taking the time to share your feedback!</strong> We read every 
            submission and use it to improve {companyName}. Your input makes a difference.
          </p>
        </div>
      </div>
    </div>
  )
}

export default FeedbackPage
