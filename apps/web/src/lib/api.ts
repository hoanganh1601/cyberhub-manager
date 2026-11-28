import { createCyberHubClient, CyberHubApiError } from "@cyberhub/api-contract";

export const api = createCyberHubClient({
  mode: "web",
  baseUrl: "",
});

export { CyberHubApiError };
