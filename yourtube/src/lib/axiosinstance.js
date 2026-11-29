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
      // Dynamic LAN resolution if accessing from another device on the network
      if (
        typeof window !== "undefined" &&
        window.location.hostname &&
        window.location.hostname !== "localhost" &&
        window.location.hostname !== "127.0.0.1"
      ) {
        if (!config.baseURL || config.baseURL.includes("localhost")) {
          config.baseURL = `${window.location.protocol}//${window.location.hostname}:5000`;
        }
      }

      if (typeof window !== "undefined" && auth?.currentUser) {
        const token = await auth.currentUser.getIdToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
          localStorage.setItem("yourtube_token", token);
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
