use super::models::*;
use crate::core::{error::*, id, now, Tx};
pub async fn code(tx: &mut Tx<'_>, prefix: &str, actor: &str) -> Result<String> {
    let year = super::service::today().format("%Y").to_string();
    let n:i64=sqlx::query_scalar("INSERT INTO code_counters(id,created_at,updated_at,created_by,prefix,year,last_number) VALUES(?1,?2,?2,?3,?4,?5,1) ON CONFLICT(prefix,year) DO UPDATE SET last_number=last_number+1,updated_at=excluded.updated_at RETURNING last_number").bind(id()).bind(now()).bind(actor).bind(prefix).bind(&year).fetch_one(&mut **tx).await?;
    Ok(format!("{prefix}-{year}-{n:04}"))
}
pub async fn insert_family(
    tx: &mut Tx<'_>,
    uid: &str,
    actor: &str,
    family_code: &str,
    v: &FamilyInput,
) -> Result<Family> {
    Ok(sqlx::query_as("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_cnic,father_alive,occupation,work_details,mother_name,mother_occupation,income_paisa,members,earners,affected_children,housing,tier,verification_notes) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18) RETURNING *").bind(uid).bind(now()).bind(actor).bind(family_code).bind(&v.father_name).bind(&v.father_cnic).bind(v.father_alive).bind(&v.occupation).bind(&v.work_details).bind(&v.mother_name).bind(&v.mother_occupation).bind(v.income_paisa).bind(v.members).bind(v.earners).bind(v.affected_children).bind(&v.housing).bind(&v.tier).bind(&v.verification_notes).fetch_one(&mut **tx).await?)
}
pub async fn update_family(tx: &mut Tx<'_>, uid: &str, v: &FamilyInput) -> Result<Family> {
    Ok(sqlx::query_as("UPDATE families SET updated_at=?,father_name=?,father_cnic=?,father_alive=?,occupation=?,work_details=?,mother_name=?,mother_occupation=?,income_paisa=?,members=?,earners=?,affected_children=?,housing=?,tier=?,verification_notes=? WHERE id=? AND deleted_at IS NULL RETURNING *").bind(now()).bind(&v.father_name).bind(&v.father_cnic).bind(v.father_alive).bind(&v.occupation).bind(&v.work_details).bind(&v.mother_name).bind(&v.mother_occupation).bind(v.income_paisa).bind(v.members).bind(v.earners).bind(v.affected_children).bind(&v.housing).bind(&v.tier).bind(&v.verification_notes).bind(uid).fetch_one(&mut **tx).await?)
}
pub async fn insert_patient(
    tx: &mut Tx<'_>,
    uid: &str,
    actor: &str,
    reg_no: &str,
    family_id: &str,
    v: &PatientInput,
) -> Result<Patient> {
    Ok(sqlx::query_as("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,b_form,village_id,address,phone,secondary_phone,lifecycle_status,status_date,status_note,diagnosis,diagnosed_on,diagnosis_center,previous_treatments,allergies,hep_b,hep_c,hiv,splenectomy,clinical_notes,extra_data) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28) RETURNING *").bind(uid).bind(now()).bind(actor).bind(reg_no).bind(family_id).bind(&v.full_name).bind(&v.dob).bind(&v.gender).bind(&v.blood_group).bind(&v.b_form).bind(&v.village_id).bind(&v.address).bind(&v.phone).bind(&v.secondary_phone).bind(&v.lifecycle_status).bind(&v.status_date).bind(&v.status_note).bind(&v.diagnosis).bind(&v.diagnosed_on).bind(&v.diagnosis_center).bind(&v.previous_treatments).bind(&v.allergies).bind(&v.hep_b).bind(&v.hep_c).bind(&v.hiv).bind(&v.splenectomy).bind(&v.clinical_notes).bind(&v.extra_data).fetch_one(&mut **tx).await?)
}
pub async fn insert_support(
    tx: &mut Tx<'_>,
    uid: &str,
    actor: &str,
    patient_id: &str,
    sequence_no: i32,
    v: &SupportInput,
) -> Result<Support> {
    Ok(sqlx::query_as("INSERT INTO patient_support_history(id,created_at,updated_at,created_by,patient_id,sequence_no,effective_on,reason,free_medicines,free_lab_tests,blood_transfusion_support,financial_assistance,monthly_stipend_pkr,notes) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) RETURNING *").bind(uid).bind(now()).bind(actor).bind(patient_id).bind(sequence_no).bind(&v.effective_on).bind(&v.reason).bind(v.free_medicines).bind(v.free_lab_tests).bind(v.blood_transfusion_support).bind(v.financial_assistance).bind(v.monthly_stipend_pkr).bind(&v.notes).fetch_one(&mut **tx).await?)
}
pub async fn family(tx: &mut Tx<'_>, uid: &str) -> Result<Family> {
    Ok(
        sqlx::query_as("SELECT * FROM families WHERE id=? AND deleted_at IS NULL")
            .bind(uid)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn patient(tx: &mut Tx<'_>, uid: &str) -> Result<Patient> {
    Ok(
        sqlx::query_as("SELECT * FROM patients WHERE id=? AND deleted_at IS NULL")
            .bind(uid)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn history(tx: &mut Tx<'_>, uid: &str) -> Result<Vec<Support>> {
    Ok(sqlx::query_as("SELECT h.*,u.username actor FROM patient_support_history h JOIN users u ON u.id=h.created_by WHERE patient_id=? ORDER BY effective_on DESC,sequence_no DESC").bind(uid).fetch_all(&mut **tx).await?)
}
pub async fn hits(
    tx: &mut Tx<'_>,
    q: &str,
    family: Option<&str>,
    limit: i64,
    after: Option<(&str, &str)>,
    narrow: (Option<&str>, Option<&str>),
) -> Result<Vec<PatientHit>> {
    let phone = if q.chars().any(char::is_alphabetic) {
        String::new()
    } else {
        super::service::digits(q)
    };
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT p.id,p.reg_no,p.full_name,f.father_name,p.village_id,p.blood_group,p.lifecycle_status,p.updated_at,{AREA_LABEL} area,coalesce(s.free_medicines,0) free_medicines,coalesce(s.free_lab_tests,0) free_lab_tests,coalesce(s.blood_transfusion_support,0) blood_transfusion_support,coalesce(s.financial_assistance,0) financial_assistance,CASE WHEN p.lifecycle_status='active' THEN (SELECT min(due_on) FROM transfusions r WHERE r.patient_id=p.id AND r.performed_on IS NULL AND r.deleted_at IS NULL AND r.cancelled_at IS NULL) END next_due,p.lifecycle_status<>'active' stopped,(SELECT r.pre_hb FROM transfusions r WHERE r.patient_id=p.id AND r.deleted_at IS NULL AND r.performed_on IS NOT NULL AND r.pre_hb IS NOT NULL ORDER BY r.performed_on DESC,r.created_at DESC,r.id LIMIT 1) last_hb,(SELECT r.performed_on FROM transfusions r WHERE r.patient_id=p.id AND r.deleted_at IS NULL AND r.performed_on IS NOT NULL AND r.pre_hb IS NOT NULL ORDER BY r.performed_on DESC,r.created_at DESC,r.id LIMIT 1) last_hb_on,(SELECT m.id FROM media m WHERE m.patient_id=p.id AND m.purpose='photo' AND m.deleted_at IS NULL ORDER BY m.created_at DESC,m.id LIMIT 1) photo_id FROM patients p JOIN families f ON p.family_id=f.id JOIN villages v ON v.id=p.village_id JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id LEFT JOIN patient_support_history s ON s.id=(SELECT id FROM patient_support_history WHERE patient_id=p.id AND effective_on<=date('now','+5 hours') ORDER BY effective_on DESC,sequence_no DESC LIMIT 1) WHERE p.deleted_at IS NULL AND f.deleted_at IS NULL AND p.family_id=coalesce(?1,p.family_id) AND (instr(lower(p.reg_no),?2)>0 OR instr(lower(p.full_name),?2)>0 OR instr(lower(f.father_name),?2)>0 OR (?3!='' AND (instr(p.phone,?3)>0 OR instr(p.secondary_phone,?3)>0)) OR instr(lower(v.name),?2)>0 OR instr(lower(coalesce(v.sub_area,'')),?2)>0) AND (?5 IS NULL OR p.reg_no<?5 OR (p.reg_no=?5 AND p.id>?6)) AND (?7 IS NULL OR p.lifecycle_status=?7) AND (?8 IS NULL OR p.village_id=?8) ORDER BY p.reg_no DESC,p.id LIMIT ?4"))).bind(family).bind(q.trim().to_lowercase()).bind(phone).bind(limit).bind(after.map(|a| a.0)).bind(after.map(|a| a.1)).bind(narrow.0).bind(narrow.1).fetch_all(&mut **tx).await?)
}

pub async fn save_media(
    tx: &mut Tx<'_>,
    obj: &crate::core::storage::Object,
    purpose: &str,
    name: Option<&str>,
) -> Result<Document> {
    Ok(sqlx::query_as("INSERT INTO media(id,created_by,created_at,updated_at,relative_key,sha256,mime,bytes,purpose,original_name) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9) RETURNING *")
.bind(obj.id.to_string()).bind(obj.owner.to_string()).bind(now()).bind(format!("{}/{}.media",obj.owner,obj.id)).bind(&obj.sha256).bind(&obj.mime).bind(obj.bytes as i64).bind(purpose).bind(name).fetch_one(&mut **tx).await?)
}
pub async fn documents(tx: &mut Tx<'_>, patient: &str) -> Result<Vec<Document>> {
    Ok(sqlx::query_as(
        "SELECT * FROM media WHERE patient_id=? AND deleted_at IS NULL ORDER BY created_at DESC,id",
    )
    .bind(patient)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn linked(tx: &mut Tx<'_>, id: &str) -> Result<crate::core::storage::Stored> {
    Ok(sqlx::query_as("SELECT m.* FROM media m LEFT JOIN lab_reports l ON l.id=m.report_id AND l.deleted_at IS NULL LEFT JOIN transfusions t ON t.id=m.transfusion_id AND t.deleted_at IS NULL LEFT JOIN doctor_consultations c ON c.id=m.consultation_id AND c.deleted_at IS NULL LEFT JOIN patient_financial_assistance a ON a.id=m.aid_id AND a.deleted_at IS NULL LEFT JOIN patients p ON p.id=coalesce(m.patient_id,l.patient_id,t.patient_id,c.patient_id,a.patient_id) WHERE m.id=? AND m.deleted_at IS NULL AND ((p.id IS NOT NULL AND p.deleted_at IS NULL) OR EXISTS(SELECT 1 FROM staff WHERE id=m.staff_id AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM accounting_vouchers WHERE id=m.voucher_id))").bind(id).fetch_one(&mut **tx).await?)
}
pub async fn attach(tx: &mut Tx<'_>, actor: &str, patient: &str, uid: &str) -> Result<()> {
    let r=sqlx::query("UPDATE media SET patient_id=?,updated_at=? WHERE purpose IN ('photo','identity','b_form','referral') AND id=? AND created_by=? AND patient_id IS NULL AND report_id IS NULL AND consultation_id IS NULL AND transfusion_id IS NULL AND voucher_id IS NULL AND aid_id IS NULL AND staff_id IS NULL AND deleted_at IS NULL").bind(patient).bind(now()).bind(uid).bind(actor).execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(DENIED);
    }
    Ok(())
}
pub async fn touch(tx: &mut Tx<'_>, patient: &str) -> Result<()> {
    sqlx::query("UPDATE patients SET updated_at=? WHERE id=?")
        .bind(now())
        .bind(patient)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
pub async fn correct(tx: &mut Tx<'_>, uid: &str, p: &PatientInput) -> Result<Patient> {
    Ok(sqlx::query_as("UPDATE patients SET updated_at=?,full_name=?,dob=?,gender=?,blood_group=?,b_form=?,village_id=?,address=?,phone=?,secondary_phone=?,diagnosis=?,diagnosed_on=?,diagnosis_center=?,previous_treatments=?,allergies=?,hep_b=?,hep_c=?,hiv=?,splenectomy=?,clinical_notes=?,extra_data=? WHERE id=? RETURNING *").bind(now()).bind(&p.full_name).bind(&p.dob).bind(&p.gender).bind(&p.blood_group).bind(&p.b_form).bind(&p.village_id).bind(&p.address).bind(&p.phone).bind(&p.secondary_phone).bind(&p.diagnosis).bind(&p.diagnosed_on).bind(&p.diagnosis_center).bind(&p.previous_treatments).bind(&p.allergies).bind(&p.hep_b).bind(&p.hep_c).bind(&p.hiv).bind(&p.splenectomy).bind(&p.clinical_notes).bind(&p.extra_data).bind(uid).fetch_one(&mut **tx).await?)
}

pub async fn sequence(tx: &mut Tx<'_>, patient: &str) -> Result<i32> {
    let seq: i32 = sqlx::query_scalar(
        "SELECT coalesce(max(sequence_no),0)+1 FROM patient_support_history WHERE patient_id=?",
    )
    .bind(patient)
    .fetch_one(&mut **tx)
    .await?;
    Ok(seq)
}
pub async fn valid_village(tx: &mut Tx<'_>, p: &PatientInput) -> Result<bool> {
    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM villages WHERE id=? AND deleted_at IS NULL)",
    )
    .bind(&p.village_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(valid)
}
pub async fn apply_status(tx: &mut Tx<'_>, i: &Lifecycle, uid: &str) -> Result<Patient> {
    let row=sqlx::query_as("UPDATE patients SET lifecycle_status=?,status_date=?,status_note=?,updated_at=? WHERE id=? RETURNING *").bind(&i.lifecycle_status).bind(&i.status_date).bind(&i.status_note).bind(now()).bind(uid).fetch_one(&mut **tx).await?;
    Ok(row)
}
pub async fn names(tx: &mut Tx<'_>, f: &Family, uid: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT p.full_name FROM patients p JOIN families f ON f.id=p.family_id WHERE p.deleted_at IS NULL AND p.id<>? AND (f.father_cnic=? OR f.id=?)").bind(uid).bind(&f.father_cnic).bind(&f.id).fetch_all(&mut **tx).await?)
}
/// Families newest code first (family_code descending, id), searched in SQL by father's name,
/// family code or CNIC (`q`, lowercase), a page at a time.
pub async fn families(
    tx: &mut Tx<'_>,
    q: &str,
    after: Option<(&str, &str)>,
    limit: i64,
) -> Result<Vec<Family>> {
    Ok(sqlx::query_as("SELECT * FROM families WHERE deleted_at IS NULL
        AND (?1='' OR instr(lower(father_name),?1)>0 OR instr(lower(family_code),?1)>0 OR instr(coalesce(father_cnic,''),?1)>0)
        AND (?2 IS NULL OR family_code<?2 OR (family_code=?2 AND id>?3))
        ORDER BY family_code DESC,id LIMIT ?4")
        .bind(q)
        .bind(after.map(|a| a.0))
        .bind(after.map(|a| a.1))
        .bind(limit)
        .fetch_all(&mut **tx)
        .await?)
}
pub async fn purpose(tx: &mut Tx<'_>, key: &str) -> Result<String> {
    Ok(sqlx::query_scalar("SELECT purpose FROM media WHERE id=?")
        .bind(key)
        .fetch_one(&mut **tx)
        .await?)
}
fn column(module: &str) -> Result<&'static str> {
    match module {
        "labs" => Ok("report_id"),
        "consultations" => Ok("consultation_id"),
        "transfusions" => Ok("transfusion_id"),
        "aid" => Ok("aid_id"),
        "accounting" => Ok("voucher_id"),
        "hr" => Ok("staff_id"),
        _ => Err(INVALID),
    }
}
pub async fn media_by_record(
    tx: &mut Tx<'_>,
    module: &str,
    ids: &[&str],
) -> Result<std::collections::HashMap<String, Vec<String>>> {
    let mut result = std::collections::HashMap::<String, Vec<String>>::new();
    if ids.is_empty() {
        return Ok(result);
    }
    let field = column(module)?;
    let sql=format!("SELECT {field},id FROM media WHERE {field} IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL ORDER BY created_at,id");
    for (record, media) in
        sqlx::query_as::<_, (String, String)>(sqlx::AssertSqlSafe(sql.to_owned()))
            .bind(serde_json::to_string(ids).map_err(|_| INTERNAL)?)
            .fetch_all(&mut **tx)
            .await?
    {
        result.entry(record).or_default().push(media);
    }
    Ok(result)
}
pub async fn clinical_ids(tx: &mut Tx<'_>, module: &str, key: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT id FROM media WHERE {}=? AND deleted_at IS NULL ORDER BY created_at",
        column(module)?
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn clinical_doc(tx: &mut Tx<'_>, key: &str) -> Result<Document> {
    Ok(
        sqlx::query_as("SELECT * FROM media WHERE id=? AND deleted_at IS NULL")
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn bind_doc(
    tx: &mut Tx<'_>,
    module: &str,
    key: &str,
    actor: &str,
    doc: &str,
) -> Result<()> {
    if sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE media SET {}=?,updated_at=? WHERE id=? AND created_by=? AND patient_id IS NULL AND report_id IS NULL AND consultation_id IS NULL AND transfusion_id IS NULL AND voucher_id IS NULL AND aid_id IS NULL AND staff_id IS NULL AND deleted_at IS NULL",column(module)?))).bind(key).bind(now()).bind(doc).bind(actor).execute(&mut **tx).await?.rows_affected()!=1{return Err(DENIED)}
    Ok(())
}

pub async fn archive(
    tx: &mut Tx<'_>,
    uid: &str,
    actor: &str,
    reason: &str,
    stamp: &str,
) -> Result<()> {
    let r = sqlx::query("UPDATE patients SET deleted_at=?1,updated_at=?1,deleted_by=?2,delete_reason=?3 WHERE id=?4 AND deleted_at IS NULL")
        .bind(stamp).bind(actor).bind(reason).bind(uid)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(MISSING);
    }
    Ok(())
}
pub async fn archived(tx: &mut Tx<'_>, uid: &str) -> Result<Patient> {
    Ok(
        sqlx::query_as("SELECT * FROM patients WHERE id=? AND deleted_at IS NOT NULL")
            .bind(uid)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn restore(tx: &mut Tx<'_>, uid: &str) -> Result<Patient> {
    Ok(sqlx::query_as("UPDATE patients SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL,updated_at=? WHERE id=? AND deleted_at IS NOT NULL RETURNING *")
        .bind(now()).bind(uid).fetch_one(&mut **tx).await?)
}
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<crate::core::audit::DeletedRecord>> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT p.id,'patient' kind,p.full_name name,p.reg_no||', group '||p.blood_group detail,{AREA_LABEL} area,p.deleted_at,u.username deleted_by,p.delete_reason reason,p.updated_at FROM patients p LEFT JOIN users u ON u.id=p.deleted_by LEFT JOIN villages v ON v.id=p.village_id LEFT JOIN tehsils t ON t.id=v.tehsil_id LEFT JOIN districts d ON d.id=t.district_id WHERE p.deleted_at IS NOT NULL ORDER BY p.deleted_at DESC,p.id")))
        .fetch_all(&mut **tx).await?)
}
/// Cancels the child's open (not performed, not cancelled) transfusion bookings with `reason`;
/// returns their ids for the audit log. Committed donors must be released first.
pub async fn cancel_bookings(
    tx: &mut Tx<'_>,
    uid: &str,
    actor: &str,
    reason: &str,
) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE transfusions SET cancelled_at=?1,cancelled_by=?2,cancel_reason=?3,updated_at=?1 WHERE patient_id=?4 AND deleted_at IS NULL AND performed_on IS NULL AND cancelled_at IS NULL RETURNING id")
        .bind(now()).bind(actor).bind(reason).bind(uid).fetch_all(&mut **tx).await?)
}
/// Soft deletes the child's scheduled checkups; returns their ids for the audit log.
pub async fn close_checkups(tx: &mut Tx<'_>, uid: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE doctor_consultations SET deleted_at=?1,updated_at=?1 WHERE patient_id=?2 AND deleted_at IS NULL AND status='scheduled' RETURNING id")
        .bind(now()).bind(uid).fetch_all(&mut **tx).await?)
}
/// Children (archived ones left out) with the same name and father, the same father's CNIC or
/// the same phone. Names arrive normalized (single spaces, lowercase); CNIC and phone as digits,
/// phone compared on its last ten digits so 0300 and +92 300 numbers meet.
pub async fn matches(
    tx: &mut Tx<'_>,
    name: &str,
    father: &str,
    cnic: &str,
    phone: &str,
) -> Result<Vec<PatientMatch>> {
    Ok(sqlx::query_as(
        "SELECT p.id,p.reg_no,p.full_name,f.father_name,p.phone,p.secondary_phone,f.father_cnic
        FROM patients p JOIN families f ON f.id=p.family_id WHERE p.deleted_at IS NULL AND (
        (?1<>'' AND ?2<>'' AND lower(trim(p.full_name))=?1 AND lower(trim(f.father_name))=?2)
        OR (?3<>'' AND f.father_cnic=?3)
        OR (length(?4)>=10 AND (substr(p.phone,-10)=?4 OR substr(coalesce(p.secondary_phone,''),-10)=?4)))
        ORDER BY p.reg_no LIMIT 20",
    )
    .bind(name)
    .bind(father)
    .bind(cnic)
    .bind(phone)
    .fetch_all(&mut **tx)
    .await?)
}
