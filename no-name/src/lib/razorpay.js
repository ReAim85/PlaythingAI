// Loads Razorpay Checkout (https://checkout.razorpay.com/v1/checkout.js) once, the first time someone buys.
const CHECKOUT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
let loading = null;

export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = CHECKOUT_URL;
      script.async = true;
      script.onload = () => {
        if (window.Razorpay) resolve(window.Razorpay);
        else reject(new Error("The payment window didn't load. Please try again."));
      };
      script.onerror = () => {
        loading = null; // let the next click try again
        script.remove();
        reject(new Error("Couldn't load the payment window. Check your connection and try again."));
      };
      document.body.appendChild(script);
    });
  }
  return loading;
}
