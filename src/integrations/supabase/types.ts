export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      app_config: {
        Row: {
          ai_auto_reply_enabled: boolean
          ai_human_handover_minutes: number
          ai_system_prompt: string | null
          fb_app_secret_enc: string | null
          fb_page_id: string | null
          fb_page_token_enc: string | null
          fb_secrets_updated_at: string | null
          id: string
          sandbox_mode: boolean
          system_shutdown: boolean
          updated_at: string
          webhook_verify_token: string | null
        }
        Insert: {
          ai_auto_reply_enabled?: boolean
          ai_human_handover_minutes?: number
          ai_system_prompt?: string | null
          fb_app_secret_enc?: string | null
          fb_page_id?: string | null
          fb_page_token_enc?: string | null
          fb_secrets_updated_at?: string | null
          id?: string
          sandbox_mode?: boolean
          system_shutdown?: boolean
          updated_at?: string
          webhook_verify_token?: string | null
        }
        Update: {
          ai_auto_reply_enabled?: boolean
          ai_human_handover_minutes?: number
          ai_system_prompt?: string | null
          fb_app_secret_enc?: string | null
          fb_page_id?: string | null
          fb_page_token_enc?: string | null
          fb_secrets_updated_at?: string | null
          id?: string
          sandbox_mode?: boolean
          system_shutdown?: boolean
          updated_at?: string
          webhook_verify_token?: string | null
        }
        Relationships: []
      }
      campaign_recipients: {
        Row: {
          campaign_id: string
          created_at: string
          customer_id: string
          error_code: string | null
          error_msg: string | null
          id: string
          sent_at: string | null
          skip_reason: string | null
          status: string
        }
        Insert: {
          campaign_id: string
          created_at?: string
          customer_id: string
          error_code?: string | null
          error_msg?: string | null
          id?: string
          sent_at?: string | null
          skip_reason?: string | null
          status?: string
        }
        Update: {
          campaign_id?: string
          created_at?: string
          customer_id?: string
          error_code?: string | null
          error_msg?: string | null
          id?: string
          sent_at?: string | null
          skip_reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_recipients_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_recipients_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          batch_interval_minutes: number
          batch_size: number
          completed_at: string | null
          created_at: string
          delay_ms: number
          dry_run: boolean
          failed_count: number
          id: string
          last_batch_at: string | null
          message_text: string
          msg_type: string
          name: string
          scheduled_at: string | null
          segment_config: Json
          sent_count: number
          skipped_count: number
          status: string
          total_recipients: number
        }
        Insert: {
          batch_interval_minutes?: number
          batch_size?: number
          completed_at?: string | null
          created_at?: string
          delay_ms?: number
          dry_run?: boolean
          failed_count?: number
          id?: string
          last_batch_at?: string | null
          message_text: string
          msg_type: string
          name: string
          scheduled_at?: string | null
          segment_config?: Json
          sent_count?: number
          skipped_count?: number
          status?: string
          total_recipients?: number
        }
        Update: {
          batch_interval_minutes?: number
          batch_size?: number
          completed_at?: string | null
          created_at?: string
          delay_ms?: number
          dry_run?: boolean
          failed_count?: number
          id?: string
          last_batch_at?: string | null
          message_text?: string
          msg_type?: string
          name?: string
          scheduled_at?: string | null
          segment_config?: Json
          sent_count?: number
          skipped_count?: number
          status?: string
          total_recipients?: number
        }
        Relationships: []
      }
      customers: {
        Row: {
          ad_referral_ad_id: string | null
          ad_referral_id: string | null
          ad_window_expires_at: string | null
          ai_paused_until: string | null
          ai_reason: string | null
          created_at: string
          do_not_contact: boolean
          fb_psid: string
          first_interaction: string | null
          followup_stage: number
          id: string
          last_analyzed_at: string | null
          last_campaign_id: string | null
          last_followup_at: string | null
          last_interaction: string | null
          last_message_sent_at: string | null
          lead_status: string
          marketing_optin_expires_at: string | null
          marketing_optin_token: string | null
          name: string | null
          notes: string | null
          opt_out_at: string | null
          opt_out_reason: string | null
          opt_out_trigger_text: string | null
          opted_in_otn: boolean
          otn_token: string | null
          platform: string
          tags: string[]
          window_expires_at: string | null
        }
        Insert: {
          ad_referral_ad_id?: string | null
          ad_referral_id?: string | null
          ad_window_expires_at?: string | null
          ai_paused_until?: string | null
          ai_reason?: string | null
          created_at?: string
          do_not_contact?: boolean
          fb_psid: string
          first_interaction?: string | null
          followup_stage?: number
          id?: string
          last_analyzed_at?: string | null
          last_campaign_id?: string | null
          last_followup_at?: string | null
          last_interaction?: string | null
          last_message_sent_at?: string | null
          lead_status?: string
          marketing_optin_expires_at?: string | null
          marketing_optin_token?: string | null
          name?: string | null
          notes?: string | null
          opt_out_at?: string | null
          opt_out_reason?: string | null
          opt_out_trigger_text?: string | null
          opted_in_otn?: boolean
          otn_token?: string | null
          platform?: string
          tags?: string[]
          window_expires_at?: string | null
        }
        Update: {
          ad_referral_ad_id?: string | null
          ad_referral_id?: string | null
          ad_window_expires_at?: string | null
          ai_paused_until?: string | null
          ai_reason?: string | null
          created_at?: string
          do_not_contact?: boolean
          fb_psid?: string
          first_interaction?: string | null
          followup_stage?: number
          id?: string
          last_analyzed_at?: string | null
          last_campaign_id?: string | null
          last_followup_at?: string | null
          last_interaction?: string | null
          last_message_sent_at?: string | null
          lead_status?: string
          marketing_optin_expires_at?: string | null
          marketing_optin_token?: string | null
          name?: string | null
          notes?: string | null
          opt_out_at?: string | null
          opt_out_reason?: string | null
          opt_out_trigger_text?: string | null
          opted_in_otn?: boolean
          otn_token?: string | null
          platform?: string
          tags?: string[]
          window_expires_at?: string | null
        }
        Relationships: []
      }
      lead_status_history: {
        Row: {
          created_at: string
          customer_id: string
          from_status: string | null
          id: string
          reason: string | null
          source: string
          to_status: string
        }
        Insert: {
          created_at?: string
          customer_id: string
          from_status?: string | null
          id?: string
          reason?: string | null
          source?: string
          to_status: string
        }
        Update: {
          created_at?: string
          customer_id?: string
          from_status?: string | null
          id?: string
          reason?: string | null
          source?: string
          to_status?: string
        }
        Relationships: []
      }
      message_logs: {
        Row: {
          campaign_id: string | null
          created_at: string
          customer_id: string | null
          direction: string
          fb_message_id: string | null
          fb_psid: string
          id: string
          message_text: string | null
          policy_used: string | null
        }
        Insert: {
          campaign_id?: string | null
          created_at?: string
          customer_id?: string | null
          direction: string
          fb_message_id?: string | null
          fb_psid: string
          id?: string
          message_text?: string | null
          policy_used?: string | null
        }
        Update: {
          campaign_id?: string | null
          created_at?: string
          customer_id?: string | null
          direction?: string
          fb_message_id?: string | null
          fb_psid?: string
          id?: string
          message_text?: string | null
          policy_used?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "message_logs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_logs_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_current_user_admin: { Args: never; Returns: boolean }
      is_system_shutdown: { Args: never; Returns: boolean }
    }
    Enums: {
      app_role: "admin"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin"],
    },
  },
} as const
