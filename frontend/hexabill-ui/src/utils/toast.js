import toast from 'react-hot-toast'

// Route all toast calls through AppToaster's unified Apple-style frosted notification bar
// instead of overriding with loud solid colored rectangles.
export const showToast = {
  success: (message, opts) => toast.success(message, { duration: 3200, ...opts }),
  error: (message, opts) => toast.error(message, { duration: 5000, ...opts }),
  warning: (message, opts) => toast(message, { duration: 4000, ...opts }),
  info: (message, opts) => toast(message, { duration: 3500, ...opts }),
  loading: (message, opts) => toast.loading(message, opts),
}

export default showToast
