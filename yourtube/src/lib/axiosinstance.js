import axios from "axios";
import { auth } from "./firebase";

const baseURL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

const axiosInstance = axios.create({
  baseURL,
  withCredentials: true,
});

// Automatically attach Firebase ID Token and resolve LAN backend URL
axiosInstance.interceptors.request.use(
  async (config) => {
    try {
      // Dynamic LAN resolution only if accessing from a local private network
      if (
        typeof window !== "undefined" &&
        window.location.hostname &&
        /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname)
      ) {
        if (!config.baseURL || config.baseURL.includes("localhost")) {
          config.baseURL = `${window.location.protocol}//${window.location.hostname}:5000`;
        }
      }

      if (typeof window !== "undefined") {
        const storedDeviceId = localStorage.getItem("yourtube_device_id");
        if (storedDeviceId) {
          config.headers["x-device-id"] = storedDeviceId;
        }
      }

      if (typeof window !== "undefined") {
        if (auth?.currentUser) {
          const token = await auth.currentUser.getIdToken();
          if (token) {
            config.headers.Authorization = `Bearer ${token}`;
            localStorage.setItem("yourtube_token", token);
          }
        } else if (!config.headers.Authorization) {
          const cachedToken = localStorage.getItem("yourtube_token");
          if (cachedToken) {
            config.headers.Authorization = `Bearer ${cachedToken}`;
          }
        }
      }
    } catch (error) {
      console.warn("Failed to attach Firebase token to request:", error);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Refresh expired Firebase tokens once on 401 and surface verification-required events cleanly
axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalConfig = error?.config;
    const status = error?.response?.status;

    if (
      status === 401 &&
      typeof window !== "undefined" &&
      auth?.currentUser &&
      originalConfig &&
      !originalConfig._retriedAuth
    ) {
      try {
        originalConfig._retriedAuth = true;
        const freshToken = await auth.currentUser.getIdToken(true);
        if (freshToken) {
          localStorage.setItem("yourtube_token", freshToken);
          originalConfig.headers = originalConfig.headers || {};
          originalConfig.headers.Authorization = `Bearer ${freshToken}`;
          return axiosInstance(originalConfig);
        }
      } catch (refreshError) {
        console.warn("Failed to refresh Firebase ID token:", refreshError);
      }
    }

    if (status === 403 && error?.response?.data?.requiresOtp && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("yourtube:verification-required", {
          detail: error.response.data,
        })
      );
    }

    return Promise.reject(error);
  }
);

export default axiosInstance;
