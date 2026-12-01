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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      game_matches: {
        Row: {
          created_at: string
          finished: boolean
          id: string
          state: NonNullable<Json>
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          finished?: boolean
          id?: string
          state: NonNullable<Json>
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          finished?: boolean
          id?: string
          state?: NonNullable<Json>
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      game_sessions: {
        Row: {
          last_seen: string
          match_id: string | null
          name: string
          queued_at: string | null
          recent_case_keys: NonNullable<Json>
          room_code: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          last_seen?: string
          match_id?: string | null
          name?: string
          queued_at?: string | null
          recent_case_keys?: NonNullable<Json>
          room_code?: string | null
          user_id: string
        }
        Update: {
          last_seen?: string
          match_id?: string | null
          name?: string
          queued_at?: string | null
          recent_case_keys?: NonNullable<Json>
          room_code?: string | null
          user_id?: string
        }
        Relationships: []
      }
      leaderboard: {
        Row: {
          games: number
          name: string
          name_key: string
          premium_tier: number
          score: number
          updated_at: string
          wins: number
        }
        ComputedFields: never
        Insert: {
          games?: number
          name: string
          name_key: string
          premium_tier?: number
          score?: number
          updated_at?: string
          wins?: number
        }
        Update: {
          games?: number
          name?: string
          name_key?: string
          premium_tier?: number
          score?: number
          updated_at?: string
          wins?: number
        }
        Relationships: []
      }
      legacy_users: {
        Row: {
          avatar: string | null
          claimed_at: string | null
          claimed_by: string | null
          created_ms: number | null
          email: string
          legacy_id: string
          name: string
          premium_tier: number
          premium_until: number
          stats: Json | null
          used_free_trial: boolean
        }
        ComputedFields: never
        Insert: {
          avatar?: string | null
          claimed_at?: string | null
          claimed_by?: string | null
          created_ms?: number | null
          email: string
          legacy_id: string
          name: string
          premium_tier?: number
          premium_until?: number
          stats?: Json | null
          used_free_trial?: boolean
        }
        Update: {
          avatar?: string | null
          claimed_at?: string | null
          claimed_by?: string | null
          created_ms?: number | null
          email?: string
          legacy_id?: string
          name?: string
          premium_tier?: number
          premium_until?: number
          stats?: Json | null
          used_free_trial?: boolean
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar: string | null
          created_at: string
          email: string | null
          google: boolean
          id: string
          legacy_id: string | null
          name: string
          premium_tier: number
          premium_until: number
          stats: Json | null
          updated_at: string
          used_free_trial: boolean
        }
        ComputedFields: never
        Insert: {
          avatar?: string | null
          created_at?: string
          email?: string | null
          google?: boolean
          id: string
          legacy_id?: string | null
          name?: string
          premium_tier?: number
          premium_until?: number
          stats?: Json | null
          updated_at?: string
          used_free_trial?: boolean
        }
        Update: {
          avatar?: string | null
          created_at?: string
          email?: string | null
          google?: boolean
          id?: string
          legacy_id?: string | null
          name?: string
          premium_tier?: number
          premium_until?: number
          stats?: Json | null
          updated_at?: string
          used_free_trial?: boolean
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_queue_opponent: {
        Args: { _me: string }
        Returns: {
          last_seen: string
          match_id: string | null
          name: string
          queued_at: string | null
          recent_case_keys: NonNullable<Json>
          room_code: string | null
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "game_sessions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_room_host: {
        Args: { _code: string; _me: string }
        Returns: {
          last_seen: string
          match_id: string | null
          name: string
          queued_at: string | null
          recent_case_keys: NonNullable<Json>
          room_code: string | null
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "game_sessions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      record_leaderboard: {
        Args: { _name: string; _score: number; _tier: number; _won: boolean }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
