import request from "supertest";
import TrustedDevice from "../../Modals/TrustedDevice.js";
import { hashDeviceId } from "../../services/securityService.js";

export const TEST_DEVICE_ID = "test-trusted-device-fixture-001";

/**
 * Seeds an active, verified TrustedDevice record for automated feature tests.
 */
export async function trustDeviceForUser(userId, deviceId = TEST_DEVICE_ID, options = {}) {
  const {
    city = "Unknown",
    state = "Unknown",
    country = "India",
    ip = "127.0.0.1",
  } = options;

  return TrustedDevice.create({
    user: userId,
    hashedDeviceId: hashDeviceId(deviceId),
    deviceName: "Test Browser on Linux",
    browser: "Chrome",
    os: "Linux",
    ip,
    city,
    state,
    country,
    isTrusted: true,
    isRevoked: false,
    lastLoginAt: new Date(),
  });
}

/**
 * Wraps supertest(app) so requests automatically include a trusted x-device-id
 * header unless explicitly overridden.
 */
export function requestWithDevice(appInstance, deviceId = TEST_DEVICE_ID, extraHeaders = {}) {
  const base = request(appInstance);
  const methods = ["get", "post", "put", "patch", "delete", "head", "options"];

  return new Proxy(base, {
    get(target, prop) {
      if (typeof prop === "string" && methods.includes(prop)) {
        return (...args) => {
          const reqBuilder = target[prop](...args).set("x-device-id", deviceId);
          for (const [k, v] of Object.entries(extraHeaders)) {
            reqBuilder.set(k, v);
          }
          return reqBuilder;
        };
      }
      const val = target[prop];
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}
