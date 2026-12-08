export interface SubscriberGroupRef {
  id: number;
  name: string;
}

export interface Subscriber {
  id: number;
  email: string;
  name: string | null;
  groups: SubscriberGroupRef[];
  created_at: string;
  status: "active" | "unsubscribed";
}

export interface Group {
  is_test?: number;
  id: number;
  name: string;
  created_at: string;
  subscriber_count: number;
}

export interface Draft {
  images_json?: string;
  source_send_log_id?: number | null;
  id: number;
  subject: string;
  html_content: string;
  prompt: string;
  updated_at: string;
}

export interface SendLog {
  id: number;
  subject: string;
  html_content: string;
  recipient_count: number;
  sent_at: string;
  status: "sent" | "failed" | "partial";
  prompt: string | null;
}

export interface SavedImage {
  id: number;
  url: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}
