use super::models::*;
use crate::core::{error::*, Tx};
use sqlx::{Row, TypeInfo, ValueRef};
pub async fn stats(tx: &mut Tx<'_>, today: &str) -> Result<(u32, u32, u32, u32, u32)> {
    Ok(sqlx::query_as("SELECT count(*),coalesce(sum(free_medicines),0),coalesce(sum(free_lab_tests),0),coalesce(sum(blood_transfusion_support),0),coalesce(sum(financial_assistance),0) FROM patients p LEFT JOIN patient_support_history s ON s.id=(SELECT id FROM patient_support_history WHERE patient_id=p.id AND effective_on<=? ORDER BY effective_on DESC,sequence_no DESC LIMIT 1) WHERE p.deleted_at IS NULL AND p.lifecycle_status='active'").bind(today).fetch_one(&mut **tx).await?)
}
pub async fn report(tx: &mut Tx<'_>, key: &str, f: &crate::core::http::Filters) -> Result<Report> {
    let (labels,sql)=match key{"area"=>("District|Tehsil|Village|Children","SELECT d.name,t.name,v.name||coalesce(' ('||nullif(trim(v.sub_area),'')||')',''),count(*) FROM patients p JOIN villages v ON p.village_id=v.id JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id WHERE p.deleted_at IS NULL AND p.lifecycle_status='active' GROUP BY v.id ORDER BY d.name,t.name,v.name"),"blood-groups"=>("Group|Active children","WITH g(name,position) AS (VALUES ('A+',1),('A-',2),('B+',3),('B-',4),('O+',5),('O-',6),('AB+',7),('AB-',8)) SELECT g.name,(SELECT count(*) FROM patients p WHERE p.blood_group=g.name AND p.deleted_at IS NULL AND p.lifecycle_status='active') FROM g ORDER BY g.position"),"deserving-families"=>("Family|Father|Tier|Monthly PKR","SELECT family_code,father_name,tier,printf('%,d.%02d',income_paisa/100,income_paisa%100) FROM families WHERE deleted_at IS NULL AND EXISTS(SELECT 1 FROM patients p WHERE p.family_id=families.id AND p.deleted_at IS NULL AND p.lifecycle_status='active') AND tier IN ('partial','zakat_eligible') ORDER BY family_code"),"monthly-transfusions"=>("Date|Registration|Facility|Quantity|Unit","SELECT performed_on,p.reg_no,facility,quantity,unit FROM transfusions r JOIN patients p ON p.id=r.patient_id WHERE p.deleted_at IS NULL AND r.deleted_at IS NULL AND substr(performed_on,1,7)=?1 ORDER BY performed_on"),"monthly-checkups"=>("Seen|Registration|Doctor|Clinic","SELECT completed_on,p.reg_no,doctor,facility FROM doctor_consultations c JOIN patients p ON p.id=c.patient_id WHERE p.deleted_at IS NULL AND c.status='completed' AND c.deleted_at IS NULL AND substr(completed_on,1,7)=?1 ORDER BY completed_on"),"dispensed"=>("Medicine|Strength|Unit|Dispensed","SELECT d.name,d.strength,d.unit,sum(i.quantity) FROM medicine_issuances i JOIN medicine_stock_batches b ON i.batch_id=b.id JOIN medicines d ON d.id=b.medicine_id JOIN patients p ON p.id=i.patient_id WHERE p.deleted_at IS NULL AND i.deleted_at IS NULL AND substr(i.issued_on,1,7)=?1 GROUP BY d.id"),"stock"=>("Medicine|Strength|Unit|Available|Low at","SELECT d.name,d.strength,d.unit,coalesce(sum(b.remaining),0),d.low_threshold FROM medicines d LEFT JOIN medicine_stock_batches b ON b.medicine_id=d.id AND b.deleted_at IS NULL AND b.expires_on>=date('now','+5 hours') WHERE d.deleted_at IS NULL GROUP BY d.id"),"assistance"=>("Paid|Registration|Type|Fund|PKR","SELECT a.paid_on,p.reg_no,a.kind,a.fund,printf('%,d.%02d',a.amount_paisa/100,a.amount_paisa%100) FROM patient_financial_assistance a JOIN patients p ON p.id=a.patient_id WHERE p.deleted_at IS NULL AND a.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM accounting_vouchers av JOIN voucher_voids z ON z.voucher_id=av.id WHERE av.aid_id=a.id) AND substr(a.paid_on,1,7)=?1 AND (?2 IS NULL OR a.fund=?2) ORDER BY paid_on"),_=>return Err(MISSING)};
    let month = f.period()?;
    let mut query = sqlx::query(sql);
    if sql.contains("?1") {
        query = query.bind(&month)
    }
    if sql.contains("?2") {
        query = query.bind(&f.fund)
    }
    let mut rows = vec![];
    for r in query.fetch_all(&mut **tx).await? {
        let mut line = vec![];
        for i in 0..r.len() {
            let raw = r.try_get_raw(i)?;
            line.push(match raw.type_info().name() {
                "INTEGER" => r.try_get::<i64, _>(i)?.to_string(),
                "REAL" => r.try_get::<f64, _>(i)?.to_string(),
                "NULL" => String::new(),
                _ => r.try_get(i)?,
            })
        }
        rows.push(line)
    }
    // Count reports end with a Total row so screens, A4 and CSV agree (zero rows are kept).
    if matches!(key, "area" | "blood-groups") {
        let last = labels.split('|').count() - 1;
        let total: i64 = rows
            .iter()
            .map(|r| r[last].parse::<i64>().unwrap_or_default())
            .sum();
        let mut line = vec![String::new(); last + 1];
        line[0] = "Total".into();
        line[last] = total.to_string();
        rows.push(line);
    }
    // "blood-groups" -> "Blood Groups"
    let name = key
        .split('-')
        .map(|w| {
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().chain(c).collect::<String>())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ");
    let title = if key == "area" {
        "Children by Area".into()
    } else if sql.contains("?1") {
        format!("{name}, {month}")
    } else {
        name
    };
    Ok(Report {
        title,
        columns: labels.split('|').map(String::from).collect(),
        rows,
        totals_paisa: Default::default(),
    })
}
/// Name of a payment account for printed payroll ("Paid from"); empty when it is gone.
pub async fn account_name(tx: &mut Tx<'_>, id: &str) -> Result<String> {
    Ok(
        sqlx::query_scalar::<_, String>("SELECT name FROM accounts WHERE id=?")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .unwrap_or_default(),
    )
}
