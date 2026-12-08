import { createClient } from "@/shared/db/supabase.server";
import { invalidateAccountStatus } from "@/shared/auth/account-status";

export type AuditLogFilters = {
  module?: string;
  actorUserId?: string;
  role?: string;
  search?: string;
  /** ISO timestamps (inclusive). */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

export type AuditLogRow = {
  id: string;
  actor_user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  patient_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  metadata: Record<string, any> | null;
  created_at: string;
  actor: { id: string; email: string | null; mobile: string | null; role: string } | null;
  actor_name: string | null;
};

export type AdminDashboardStats = {
  totalPatients: number;
  totalPractitioners: number;
  totalAppointments: number;
  totalOrders: number;
  revenue: number;
  pendingVerifications: number;
  totalClinics: number;
  totalMedicines: number;
};

export type CreatePractitionerInput = {
  name: string;
  specialty: string;
  qualification: string;
  hprId: string;
  email: string;
  phone: string;
  practiceType: "independent" | "hospital" | "both";
  clinicName: string;
  hospitalIds: string[];
  city: string;
};

export type CreatePatientInput = {
  name: string;
  phone: string;
  email: string;
  dob: string;
  gender: string;
  city: string;
  abha: boolean;
  abhaId?: string;
};

export type CreateClinicInput = {
  name: string;
  address: string;
  city: string;
  state: string;
  pin: string;
  hfrId: string;
  phone: string;
};

export class AdminRepository {
  static async getDashboardStats(): Promise<AdminDashboardStats> {
    const supabase = await createClient();
    const [pats, pracs, appts, ords, pendingV, clinics, meds] = await Promise.all([
      supabase.from("patients").select("id", { count: "exact", head: true }),
      supabase.from("practitioners").select("id", { count: "exact", head: true }),
      supabase.from("appointments").select("id", { count: "exact", head: true }),
      supabase.from("orders").select("id", { count: "exact", head: true }),
      supabase.from("practitioners").select("id", { count: "exact", head: true }).eq("verification_status", "pending"),
      supabase.from("clinics").select("id", { count: "exact", head: true }),
      supabase.from("medicines").select("id", { count: "exact", head: true }),
    ]);

    return {
      totalPatients: pats.count ?? 0,
      totalPractitioners: pracs.count ?? 0,
      totalAppointments: appts.count ?? 0,
      totalOrders: ords.count ?? 0,
      revenue: 0,
      pendingVerifications: pendingV.count ?? 0,
      totalClinics: clinics.count ?? 0,
      totalMedicines: meds.count ?? 0,
    };
  }

  static async getPractitioners(): Promise<any[]> {
    const supabase = await createClient();

    // Auto-sync any user with role 'practitioner' or 'doctor' missing from 'practitioners' table
    try {
      const { data: docUsers } = await supabase
        .from("users")
        .select("id, email, mobile, role")
        .in("role", ["practitioner", "doctor"]);

      if (docUsers && docUsers.length > 0) {
        const { data: existingPracs } = await supabase
          .from("practitioners")
          .select("user_id");

        const existingUserIds = new Set((existingPracs || []).map((p) => p.user_id));

        for (const u of docUsers) {
          if (u.id && !existingUserIds.has(u.id)) {
            const nameFromEmail = u.email ? u.email.split("@")[0] : "Practitioner";
            const formattedName = nameFromEmail.charAt(0).toUpperCase() + nameFromEmail.slice(1);

            await supabase.from("practitioners").insert({
              user_id: u.id,
              full_name: `Dr. ${formattedName}`,
              disciplines: ["Ayurveda"],
              specializations: ["Ayurveda"],
              qualifications: ["BAMS"],
              verification_status: "pending",
            });
          }
        }
      }
    } catch (syncErr: any) {
      console.error("[AdminRepository] Practitioner auto-sync warning:", syncErr.message);
    }

    const { data, error } = await supabase
      .from("practitioners")
      .select("id, user_id, full_name, disciplines, specializations, qualifications, experience_years, verification_status, rating_avg, rating_count, consultation_count, created_at, hpr_id, clinic_hospital_name, city, user:users ( mobile, email ), clinic_practitioners ( clinic:clinics ( id, name, city ) )")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[AdminRepository] Error fetching practitioners:", error.message);
      throw new Error("Failed to fetch practitioners from database");
    }
    return data ?? [];
  }

  static async verifyPractitioner(id: string, status: "verified" | "rejected", reason?: string): Promise<void> {
    const supabase = await createClient();
    const updates: Record<string, unknown> = { verification_status: status };
    if (reason) updates.rejection_reason = reason;

    const { data: prac, error } = await supabase
      .from("practitioners")
      .update(updates)
      .eq("id", id)
      .select("user_id")
      .single();

    if (error) {
      console.error("[AdminRepository] Error verifying practitioner:", error.message);
      throw new Error(error.message);
    }

    if (prac?.user_id) {
      await supabase
        .from("users")
        .update({ role: "practitioner" })
        .eq("id", prac.user_id);
    }
  }

  static async createPractitioner(p: CreatePractitionerInput): Promise<void> {
    const supabase = await createClient();

    // 1. Resolve existing user or insert new user
    let userId: string;
    const { data: existingUser } = await supabase
      .from("users")
      .select("id")
      .eq("email", p.email)
      .maybeSingle();

    if (existingUser) {
      userId = existingUser.id;
      await supabase.from("users").update({ role: "practitioner", mobile: p.phone || undefined }).eq("id", userId);
    } else {
      const { data: user, error: userErr } = await supabase
        .from("users")
        .insert({
          mobile: p.phone,
          email: p.email,
          role: "practitioner",
        })
        .select("id")
        .single();

      if (userErr || !user) {
        console.error("[AdminRepository] Error creating practitioner user:", userErr);
        throw new Error(userErr?.message ?? "Failed to create practitioner user");
      }
      userId = user.id;
    }

    // 2. Upsert into practitioners table
    const { data: prac, error: pracErr } = await supabase
      .from("practitioners")
      .upsert({
        user_id: userId,
        full_name: p.name,
        disciplines: [p.specialty],
        specializations: [p.specialty],
        qualifications: [p.qualification],
        hpr_id: p.hprId,
        verification_status: "pending",
      }, { onConflict: "user_id" })
      .select("id")
      .single();

    if (pracErr || !prac) {
      console.error("[AdminRepository] Error creating practitioner profile:", pracErr);
      throw new Error(pracErr?.message ?? "Failed to create practitioner profile");
    }

    if (p.hospitalIds && p.hospitalIds.length > 0) {
      const associations = p.hospitalIds.map((hid) => ({
        clinic_id: hid,
        practitioner_id: prac.id,
      }));
      const { error: assocErr } = await supabase.from("clinic_practitioners").insert(associations);
      if (assocErr) {
        console.error("[AdminRepository] Error creating clinic affiliations:", assocErr.message);
      }
    }
  }

  /**
   * Account owners, each with their family members nested under them.
   * Family members have their own `patients` row (no login, user_id null) —
   * they are returned inside `familyMembers` of their owner rather than as
   * top-level patients, with their phone/relationship from `family_members`.
   * `lastVisit` is the latest consultation's date (consultations are created
   * when the doctor completes the visit; `session_start` is never set).
   */
  static async getPatients(): Promise<any[]> {
    const supabase = await createClient();
    const [{ data, error }, { data: familyRows, error: familyError }] = await Promise.all([
      supabase
        .from("patients")
        .select("id, user_id, full_name, date_of_birth, gender, prakriti, city, created_at, user:users ( mobile, email, is_active, abha:abha_links ( abha_id ) ), consultations ( id, created_at, session_start, is_complete, practitioner:practitioners ( id, full_name, disciplines ) )")
        .order("created_at", { ascending: false }),
      supabase
        .from("family_members")
        .select("id, owner_patient_id, patient_id, full_name, relationship, date_of_birth, gender, phone, blood_group, is_active, created_at"),
    ]);

    if (error) {
      console.error("[AdminRepository] Error fetching patients:", error.message);
      throw new Error("Failed to fetch patients from database");
    }
    if (familyError) {
      console.error("[AdminRepository] Error fetching family members:", familyError.message);
    }

    const withVisitStats = (pat: any) => {
      const consultations = (pat?.consultations ?? []) as any[];
      const latest = consultations.reduce<string | null>((acc, c) => {
        const at = c.session_start || c.created_at;
        return at && (!acc || new Date(at).getTime() > new Date(acc).getTime()) ? at : acc;
      }, null);
      return { consultations, lastVisitAt: latest };
    };

    const patientById = new Map<string, any>((data ?? []).map((p: any) => [p.id, p]));
    const familyPatientIds = new Set<string>();
    const familyByOwner = new Map<string, any[]>();

    for (const fm of familyRows ?? []) {
      if (fm.patient_id) familyPatientIds.add(fm.patient_id);
      if (!fm.owner_patient_id) continue;
      const memberPatient = fm.patient_id ? patientById.get(fm.patient_id) : null;
      const stats = withVisitStats(memberPatient);
      const list = familyByOwner.get(fm.owner_patient_id) ?? [];
      list.push({
        id: fm.id,
        patientId: fm.patient_id,
        full_name: fm.full_name || memberPatient?.full_name || "Family member",
        relationship: fm.relationship,
        date_of_birth: fm.date_of_birth || memberPatient?.date_of_birth,
        gender: fm.gender || memberPatient?.gender,
        phone: fm.phone,
        blood_group: fm.blood_group,
        is_active: fm.is_active !== false,
        created_at: fm.created_at,
        consultations: stats.consultations,
        lastVisitAt: stats.lastVisitAt,
      });
      familyByOwner.set(fm.owner_patient_id, list);
    }

    return (data ?? [])
      // Family members are listed under their owner, not on their own.
      .filter((pat: any) => !familyPatientIds.has(pat.id))
      .map((pat: any) => {
        const user = Array.isArray(pat.user) ? pat.user[0] : pat.user;
        const abha = Array.isArray(user?.abha) ? user.abha : user?.abha ? [user.abha] : [];
        const stats = withVisitStats(pat);
        return {
          ...pat,
          // Quick onboarding stores placeholder DOB/gender to satisfy NOT NULL
          // columns (see /api/auth/me) — don't show them as if they were real.
          date_of_birth: pat.date_of_birth === "1970-01-01" ? null : pat.date_of_birth,
          gender: pat.gender === "prefer_not_to_say" ? null : pat.gender,
          abha,
          lastVisitAt: stats.lastVisitAt,
          familyMembers: familyByOwner.get(pat.id) ?? [],
        };
      });
  }

  static async togglePatientStatus(patientId: string, isActive: boolean): Promise<void> {
    const supabase = await createClient();
    const { data: pat, error: getErr } = await supabase
      .from("patients")
      .select("user_id")
      .eq("id", patientId)
      .single();

    if (getErr || !pat) {
      console.error("[AdminRepository] Error getting patient:", getErr);
      throw new Error(getErr?.message ?? "Patient not found");
    }

    const { error } = await supabase
      .from("users")
      .update({ is_active: isActive })
      .eq("id", pat.user_id);

    if (error) {
      console.error("[AdminRepository] Error updating patient status:", error.message);
      throw new Error(error.message);
    }
    invalidateAccountStatus(pat.user_id);
  }

  static async createPatient(p: CreatePatientInput): Promise<void> {
    const supabase = await createClient();

    const { data: user, error: userErr } = await supabase
      .from("users")
      .insert({
        mobile: p.phone,
        email: p.email,
        role: "patient",
      })
      .select("id")
      .single();

    if (userErr || !user) {
      console.error("[AdminRepository] Error creating patient user:", userErr);
      throw new Error(userErr?.message ?? "Failed to create user");
    }

    const { data: pat, error: patErr } = await supabase
      .from("patients")
      .insert({
        user_id: user.id,
        full_name: p.name,
        date_of_birth: p.dob,
        gender: p.gender.toLowerCase() === "male" ? "M" : p.gender.toLowerCase() === "female" ? "F" : "O",
        city: p.city,
      })
      .select("id")
      .single();

    if (patErr || !pat) {
      console.error("[AdminRepository] Error creating patient profile:", patErr);
      throw new Error(patErr?.message ?? "Failed to create patient profile");
    }

    if (p.abha && p.abhaId) {
      const { error: abhaErr } = await supabase.from("abha_links").insert({
        user_id: user.id,
        abha_id: p.abhaId,
        abha_address: `${p.name.toLowerCase().replace(/\s+/g, "")}@abha`,
        full_name: p.name,
        date_of_birth: p.dob,
        gender: p.gender.toLowerCase() === "male" ? "M" : p.gender.toLowerCase() === "female" ? "F" : "O",
        is_verified: true,
      });
      if (abhaErr) {
        console.error("[AdminRepository] Error linking ABHA:", abhaErr.message);
      }
    }
  }

  static async getOrders(): Promise<any[]> {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("orders")
      .select("id, status, total_paise, created_at, tracking_number, logistics_partner, patient:patients ( full_name, city, user:users ( mobile ) ), order_items ( id, medicine_name, quantity, unit_price_paise, total_price_paise )")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.error("[AdminRepository] Error fetching orders:", error.message);
      throw new Error("Failed to fetch orders from database");
    }
    return data ?? [];
  }

  static async updateOrderStatus(
    orderId: string,
    status: string,
    trackingNumber?: string,
    logisticsPartner?: string
  ): Promise<void> {
    const supabase = await createClient();
    const updates: Record<string, any> = { status };
    if (trackingNumber !== undefined) updates.tracking_number = trackingNumber;
    if (logisticsPartner !== undefined) updates.logistics_partner = logisticsPartner;

    const { error } = await supabase.from("orders").update(updates).eq("id", orderId);
    if (error) {
      console.error("[AdminRepository] Error updating order status:", error.message);
      throw new Error(error.message);
    }
  }

  static async getAuditLogs(filters: AuditLogFilters): Promise<{ rows: AuditLogRow[]; total: number }> {
    const supabase = await createClient();
    const pageSize = Math.min(Math.max(Math.trunc(filters.pageSize ?? 25), 1), 100);
    const page = Math.max(Math.trunc(filters.page ?? 1), 1);
    const from = (page - 1) * pageSize;

    let query = supabase
      .from("audit_logs")
      .select(
        "id, actor_user_id, action, entity_type, entity_id, patient_id, ip_address, user_agent, metadata, created_at, actor:users!audit_logs_actor_user_id_fkey ( id, email, mobile, role )",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);

    if (filters.module) query = query.eq("entity_type", filters.module);
    if (filters.actorUserId) query = query.eq("actor_user_id", filters.actorUserId);
    if (filters.role) query = query.eq("metadata->>role", filters.role);
    if (filters.from) query = query.gte("created_at", filters.from);
    if (filters.to) query = query.lte("created_at", filters.to);

    // Free-text search: action, module, the doctor named in the record, or the
    // person who performed it (matched by name or email).
    const term = filters.search?.replace(/[%,()*{}\\"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
    if (term) {
      const actorIds = await this.findUserIdsByNameOrEmail(term);
      const conditions = [
        `action.ilike.%${term}%`,
        `entity_type.ilike.%${term}%`,
        `metadata->>doctorName.ilike.%${term}%`,
      ];
      if (actorIds.length > 0) conditions.push(`actor_user_id.in.(${actorIds.join(",")})`);
      query = query.or(conditions.join(","));
    }

    const { data, error, count } = await query;

    if (error) {
      console.error("[AdminRepository] Error fetching audit logs:", error.message);
      throw new Error("Failed to fetch audit logs from database");
    }

    const rows = (data ?? []) as any[];
    const names = await this.getDisplayNamesForUsers(
      rows.map((row) => row.actor_user_id).filter((id): id is string => Boolean(id)),
    );

    return {
      rows: rows.map((row) => {
        const actor = Array.isArray(row.actor) ? row.actor[0] ?? null : row.actor ?? null;
        return {
          ...row,
          actor,
          actor_name: (row.actor_user_id && names.get(row.actor_user_id)) || actor?.email || actor?.mobile || null,
        };
      }),
      total: count ?? rows.length,
    };
  }

  /** users.id values whose doctor / patient / assistant name or login email matches `term`. */
  private static async findUserIdsByNameOrEmail(term: string): Promise<string[]> {
    const supabase = await createClient();
    const like = `%${term}%`;
    const [users, practitioners, patients, assistants] = await Promise.all([
      supabase.from("users").select("id").ilike("email", like).limit(50),
      supabase.from("practitioners").select("user_id").ilike("full_name", like).limit(50),
      supabase.from("patients").select("user_id").ilike("full_name", like).limit(50),
      supabase.from("assistants").select("user_id").ilike("full_name", like).limit(50),
    ]);
    const ids = new Set<string>();
    (users.data ?? []).forEach((r: any) => r.id && ids.add(r.id));
    [practitioners, patients, assistants].forEach((res) =>
      (res.data ?? []).forEach((r: any) => r.user_id && ids.add(r.user_id)),
    );
    return [...ids].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 150);
  }

  /** Display names (doctor, assistant or patient full name) for a set of users.id values. */
  private static async getDisplayNamesForUsers(userIds: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return names;
    const supabase = await createClient();
    const [practitioners, assistants, patients] = await Promise.all([
      supabase.from("practitioners").select("user_id, full_name").in("user_id", ids),
      supabase.from("assistants").select("user_id, full_name").in("user_id", ids),
      supabase.from("patients").select("user_id, full_name").in("user_id", ids),
    ]);
    // Patient names first so a doctor/assistant name wins for the same account.
    [patients, assistants, practitioners].forEach((res) =>
      (res.data ?? []).forEach((r: any) => {
        if (r.user_id && r.full_name?.trim()) names.set(r.user_id, r.full_name.trim());
      }),
    );
    return names;
  }

  static async getClinics(): Promise<any[]> {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("clinics")
      .select("id, name, address_line1, city, state, pin_code, phone, is_active, hfr_id, hfr_verified, clinic_practitioners ( practitioner:practitioners ( full_name ) )")
      .order("name", { ascending: true });

    if (error) {
      console.error("[AdminRepository] Error fetching clinics:", error.message);
      throw new Error("Failed to fetch clinics from database");
    }
    return data ?? [];
  }

  static async createClinic(c: CreateClinicInput): Promise<void> {
    const supabase = await createClient();
    const { error } = await supabase.from("clinics").insert({
      name: c.name,
      address_line1: c.address,
      city: c.city,
      state: c.state,
      pin_code: c.pin,
      hfr_id: c.hfrId,
      phone: c.phone,
      is_active: true,
    });

    if (error) {
      console.error("[AdminRepository] Error creating clinic:", error.message);
      throw new Error(error.message);
    }
  }

  static async toggleClinicActive(id: string, isActive: boolean): Promise<void> {
    const supabase = await createClient();
    const { error } = await supabase.from("clinics").update({ is_active: isActive }).eq("id", id);
    if (error) {
      console.error("[AdminRepository] Error toggling clinic status:", error.message);
      throw new Error(error.message);
    }
  }
}
