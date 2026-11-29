---
Backlog Reason: ""
Compatible Build Lines: []
Completed Tasks: []
Minimum Version(s): ""
Tag: []
SPR: ""
Related Notes: []
TFS Item: ""
Related Tasks: []
Note: ""
Release Train: []
Blocked by: []
Parent task: []
Blocking: []
Status: Up next
To-do List: false
Blocked Reason: ""
Team: Release Management
Sub-task: []
icon: "icons/chemistry_green"
title: "General Testing"
---

---
```notion-button
label: Add standard tasks
icon: list-checks
steps:
  - action: insert
    position: top
    text: "- [ ] Test in .local\n- [ ] Enter CCB\n```notion-button\nlabel: Add \"Waiting for CCB meeting\" tag\nicon: tag\nsteps:\n  - action: edit-properties\n    changes:\n      - property: Tag\n        mode: add\n        value: Waiting for CCB meeting\n```\n- [ ] Confirm that CCB is approved\n```notion-button\nlabel: Remove \"Waiting for CCB meeting\" tag\nicon: x\nsteps:\n  - action: edit-properties\n    changes:\n      - property: Tag\n        mode: remove\n        value: Waiting for CCB meeting\n```\n- [ ] Deploy to 1x/2x\n- [ ] Update BCM\n- [ ] Close item on RM board\n```notion-button\nlabel: Set Status to Done\nicon: check\nsteps:\n  - action: edit-properties\n    changes:\n      - property: Status\n        mode: set\n        value: Done\n```"
```
```notion-button
label: Add subtask
icon: plus
steps:
  - action: add-subtask
    name: Subtask
    template: Templates/RM Tasks/RM Sub-task.md
```
```notion-button
label: Create new "Waiting for CCB meeting" holder task
icon: clock
confirm: Are you sure you want to create a new task? Please confirm that an open task does not already exist.
steps:
  - action: add-task
    template: Templates/RM Tasks/Waiting for CCB meeting.md
    open: tab
```
```notion-button
label: Create new "Waiting to update BCM" holder task
icon: clock
confirm: Are you sure you want to create a new task? Please confirm that an open task does not already exist.
steps:
  - action: add-task
    template: Templates/RM Tasks/Waiting to update BCM.md
    open: tab
```
