export interface ProviderStatus {
  id: string;
  name: string;
  authenticated: boolean;
  source?: string;
  label?: string;
  oauth: boolean;
  apiKey: boolean;
  usingOAuth: boolean;
  loginLabel: string;
  extension: boolean;
  modelCount: number;
}

export type LoginMethod = "oauth" | "api_key" | "logout";
export interface LoginState {
  id: string;
  status: "pending" | "done" | "error";
  message?: string;
  progress?: string;
  links?: readonly { url: string; label?: string }[];
  code?: string;
  prompt?: {
    id: string;
    type: "select" | "secret" | "manual_code" | "text";
    message: string;
    placeholder?: string;
    options?: readonly { id: string; label: string; description?: string }[];
  };
}
