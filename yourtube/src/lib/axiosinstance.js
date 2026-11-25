import axios from "axios";
import { auth } from "./firebase";

const baseURL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

const axiosInstance = axios.create({
  baseURL,
});

// Automatically attach Firebase ID Token to requests if user is signed in
axiosInstance.interceptors.request.use(
  async (config) => {
    try {
      if (typeof window !== "undefined" && auth?.currentUser) {
        const token = await auth.currentUser.getIdToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch (error) {
      console.warn("Failed to attach Firebase token to request:", error);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

export default axiosInstance;
