---
name: writing-kept-output
description: ใช้ก่อนแก้โค้ดใน repo bl1nk-kept ที่พิมพ์ข้อความให้ผู้ใช้เห็น ได้แก่ println!, eprintln!, anyhow::bail!, prompt, ผลลัพธ์ --json และข้อความช่วยเหลือของคำสั่ง kept
---

# Writing Kept Output

มาตรฐานข้อความที่ผู้ใช้เห็นจาก `kept` ใช้กับ `crate/kept-cli` และข้อความที่ `crate/kept-agent` ส่งกลับมาให้ CLI พิมพ์
ใช้กับบรรทัดที่กำลังแก้ ไม่ใช่คำสั่งให้ไล่แก้ทั้ง repo

ส่วน `kept-mcp` มีกฎเดียว: stdout เป็นของ JSON-RPC ห้าม `println!` และ log ออก stderr เท่านั้น

## Stdout And Stderr

ถามว่าบรรทัดนี้เป็น "คำตอบ" ของคำสั่ง หรือ "คำบรรยาย" ระหว่างทำ

| Stream | Content | Example |
|---|---|---|
| stdout | คำตอบที่ผู้ใช้สั่งเอา | รายการไฟล์ของ `kept find`, YAML ของ `kept config defaults show`, ผลตรวจของ `kept doctor`, ผล `--action simulate` |
| stderr | คำบรรยาย ผลข้างเคียง คำแนะนำ คำถาม | `Matched 2 of 9 file(s).`, `Added profile 'x'`, `ยกเลิกแล้ว`, คำถามของ `confirm_action` |

ผล simulate เป็นคำตอบเพราะไม่มีอะไรถูกแก้ ส่วน `Applied duplicate mutation` เป็นคำบรรยายเพราะคำตอบคือไฟล์ที่เปลี่ยนไปแล้ว

โค้ดเดิมพิมพ์ทุกอย่างลง stdout เมื่อย้ายบรรทัดไหนไป stderr ให้แก้ `crate/kept-cli/tests/public_cli.rs` ที่ตรวจบรรทัดนั้นในรอบเดียวกัน

## JSON Mode

`--json` ต้องให้ stdout เป็น JSON ก้อนเดียวที่ parse ได้เสมอเมื่อคำสั่งสำเร็จ ทุก action เมื่อล้มเหลวก่อนได้คำตอบ stdout ว่าง ข้อความอยู่ใน stderr และ exit code ไม่ใช่ 0

1. พิมพ์ payload ครั้งเดียวที่ handler ชั้นนอก ฟังก์ชันข้างในคืนข้อมูล ไม่พิมพ์เอง
2. ผลของ action ต้องอยู่ใน payload ไม่ใช่ต่อท้ายเป็นข้อความ
3. ห้ามเปิดเมนูหรือถามเมื่อมี `--json`

```rust
// BAD: JSON ตามด้วยข้อความ ทำให้ parser พัง
if json {
    println!("{}", serde_json::to_string_pretty(&report)?);
}
return run_duplicate_action(action, &canonical_root, &report, yes, Some(&snapshot.index), false);

// GOOD: ผลอยู่ใน payload ใต้ actionResult และพิมพ์ครั้งเดียว
return run_duplicate_action_as_json(action, &canonical_root, report, yes, &snapshot.index);
```

เทสต์ต้องรันคำสั่งจริงแล้ว parse stdout ทั้งก้อน การเช็กว่ามีข้อความบางคำไม่พอ

## Closed Pipe

`println!` ของ std จะ panic เมื่อปลายทางปิด pipe เช่น `kept find . | head -1`
`crate/kept-cli/src/main.rs` จึงดึง print macros ของ `anstream` มาใช้ทั้ง crate แล้ว ใน `kept-cli` เรียก `println!` และ `eprintln!` ได้ตามปกติ

ห้ามเขียน `std::println!` หรือส่ง `std::io::stdout()` ให้ library เขียนเอง ให้สร้างข้อความก่อนแล้วค่อยพิมพ์ แบบ `generate_completion`

## Message Wording

1. สะท้อนสิ่งที่ผู้ใช้สั่ง: `Added group 'billing'` ไม่ใช่ `Added successfully!`
2. บอกข้อมูลที่เอาไปใช้ต่อได้: `Converted a.md to b.json` ไม่ใช่ `Converted successfully to JSON IR!`
3. ไม่ใส่ `!` และไม่ใส่คำว่า successfully เพราะ exit code 0 บอกอยู่แล้ว
4. ไม่เรียกผู้ใช้ว่า you/your ใช้คำสั่งตรง ๆ เช่น `Run`, `Use`
5. แต่ละบรรทัดอ่านรู้เรื่องได้เอง ห้ามใช้ it ที่อ้างถึงบรรทัดก่อนหน้า
6. ครอบค่าจากผู้ใช้ด้วย `'...'` ตามที่โค้ดเดิมทำ
7. ขนาดที่ให้คนอ่านใช้หน่วย เช่น `1.4 MiB` ส่วน JSON และคอลัมน์คั่นด้วย tab ใช้ bytes ดิบ

## Errors

ใช้ `anyhow::bail!` หรือ `.context()` แล้วปล่อยให้ `main` พิมพ์ ห้ามพิมพ์ error เองแล้ว bail ซ้ำ

ข้อความต้องตอบว่า เกิดอะไรขึ้น กับอะไร และแก้อย่างไร โดยคั่นวิธีแก้ด้วย `;` และให้คำสั่งอยู่ท้ายบรรทัด

```rust
// BAD: ผู้ใช้เห็นแค่ "No such file or directory (os error 2)"
let content = std::fs::read_to_string(path)?;

// GOOD
let content = std::fs::read_to_string(path)
    .with_context(|| format!("Cannot read '{}'", path.display()))?;

// GOOD
anyhow::bail!("Cannot read index '{path}' for '{root}'; to create one, run kept scan '{root}' --output '{path}'");
```

ใช้ตัวที่มีแล้วใน `crate/kept-cli/src/helpers.rs`: `read_input_file`, `scan_root`, `load_scan_snapshot`, `parse_scan_snapshot` ส่วน registry ใช้ `load_registry_for_group`

`main` คืน `anyhow::Result` จึงพิมพ์ context ก่อน แล้วตามด้วย `Caused by:` ให้เอง

## Language

ตาม `CLAUDE.md` หัวข้อ 7: error และข้อความช่วยเหลือเป็นภาษาอังกฤษ คอมเมนต์ `// NOTE-xxx:` เป็นภาษาไทย

ข้อความ error เดิมจำนวนมากเป็นภาษาไทย ให้เขียนข้อความใหม่เป็นอังกฤษ และเปลี่ยนข้อความเดิมเฉพาะบรรทัดที่แก้อยู่ ในหนึ่งข้อความห้ามปนสองภาษา ยกเว้นชื่อคำสั่ง field และ path

## Hints

หนึ่งคำแนะนำต่อหนึ่งเรื่อง เขียนแบบ `To X, run Y` ให้คำสั่งอยู่ท้ายบรรทัดเพื่อคัดลอกง่าย
ถ้ามีสองทาง ให้รวมบรรทัดเดียวคั่นด้วย `;` และวางทางที่ใช้บ่อยกว่าไว้ท้าย

ไม่ต้องพิมพ์คำแนะนำเมื่อไม่มีอะไรต้องทำ เช่น `Fix: No action required`

## Prompts And Yes

| Prompt type | Example | `--yes` | No terminal |
|---|---|---|---|
| Mutation | trash, delete, hardlink, rollback, export-plan | ข้ามคำถามได้ | error พร้อมบอก `--action <name> --yes` |
| Optional menu | เมนูหลัง `kept scan`, เปิด editor หลัง `kept setup` | ไม่มีผล | ข้ามเงียบ ๆ |

1. ถามยืนยันด้วย `confirm_action` ใน `crate/kept-cli/src/helpers.rs` ห้ามเขียนตัวถามใหม่
2. เช็กก่อนเปิดเมนูด้วย `is_interactive_terminal`
3. คำถามต้องบอกการกระทำ จำนวน และปลายทาง ถ้าย้อนคืนไม่ได้ต้องบอกในคำถาม
4. ค่าเริ่มต้นคือไม่ทำ
5. `--yes` ไม่ข้าม safety simulation

## Order And Timing

1. คำเตือนที่พบก่อนลงมือ พิมพ์ก่อนข้อความของการลงมือ
2. งานที่นานเกินราว 400 ms ให้บอกทาง stderr ก่อนเริ่มว่ากำลังทำอะไร กับอะไร
3. ตัดสินใจครั้งเดียว แล้วส่งผลนั้นไปทั้งข้อความและการลงมือ ห้ามเช็กซ้ำคนละรอบ
4. รายละเอียดบอกครั้งเดียว ข้อความตอนเสร็จให้สั้น

## Layout

1. รายการที่มีหลายช่องคั่นด้วย tab มีหัวตารางเมื่อเป็น catalog และไม่มีช่องว่างท้ายบรรทัด
2. ไม่มีบรรทัดว่างหัวท้าย และไม่เว้นเกินหนึ่งบรรทัด
3. สถานะรายบรรทัดใช้คำที่มีอยู่แล้ว: `OK`, `ERROR`, `[BLOCKED]`, `[BAD EXTENSION]`
4. ไม่เพิ่มสี สัญลักษณ์ หรือ spinner เว้นแต่ผู้ใช้ขอ ความหมายต้องครบจากตัวหนังสือ

## Check Before Done

```bash
cargo build -p kept-cli
KEPT=target/debug/kept
set -o pipefail   # ให้เห็น exit code ของ kept ไม่ใช่ของตัว parse
$KEPT <command> --json </dev/null | bun -e 'await Bun.stdin.json()'   # JSON ก้อนเดียว
$KEPT <command> </dev/null 2>/dev/null                               # stdout เหลือเฉพาะคำตอบ
$KEPT <command> </dev/null | head -1; echo "${PIPESTATUS[0]}"        # ต้องไม่ใช่ 101
just cli-smoke
```

ที่มา: ดัดแปลงจากสกิล `writing-user-outputs` ของ `max-sixty/worktrunk` (MIT หรือ Apache-2.0)
