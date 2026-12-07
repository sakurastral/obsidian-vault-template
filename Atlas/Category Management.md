---
title: Category Management
banner: "[[default-banner.png]]"
created: 2026-11-28T22:14:39+08:00
modified: 2026-11-28T22:36:18+08:00
aliases:
description:
categories:
status:
parent:
related:
references:
sort-order: 11
---

```base
filters:
  and:
    - file.ext == "md"
    - file.inFolder("Nexus/Categories")
formulas:
  Type: |
    if(
      file.folder == "Nexus/Categories",
      "Default",
      file.folder.split("/")[2]
    )
  FallbackCover: |
    if(
      note.cover,
      note.cover,
      link("default-note-cover.png")
    )
  Review: |
    [
      if(!note.description || note.description.isEmpty(), "Missing description", ""),
      if(!note.status || note.status.isEmpty(), "Missing status", ""),
      if(
        !list(note.categories).contains(link("Vault Properties")),
        "Missing category",
        ""
      ),
      if(file.folder.containsAny("Others", "Projects") && (!note.parent || note.parent.isEmpty()), "Missing parent", "")
    ].filter(value != "").join(" · ")
properties:
  file.name:
    displayName: Category
  file.folder:
    displayName: Folder
  formula.Type:
    displayName: Type
  formula.Review:
    displayName: Review
  note.parent:
    displayName: Parent
  note.description:
    displayName: Description
  note.status:
    displayName: Status
  note.modified:
    displayName: Modified
views:
  - type: list
    name: Category Index
    groupBy:
      property: formula.Type
      direction: ASC
    order:
      - file.name
    sort:
      - property: file.name
        direction: ASC
  - type: cards
    name: Category Gallery
    groupBy:
      property: formula.Type
      direction: ASC
    order:
      - file.name
      - description
      - formula.Type
    sort:
      - property: file.name
        direction: ASC
    image: formula.FallbackCover
    imageAspectRatio: 0.45
  - type: table
    name: All Categories
    groupBy:
      property: formula.Type
      direction: ASC
    order:
      - file.name
      - parent
      - description
      - status
      - modified
    sort:
      - property: file.name
        direction: ASC
    summaries:
      file.name: Filled
  - type: table
    name: Root Categories
    filters:
      and:
        - "!note.parent || list(note.parent).isEmpty()"
    groupBy:
      property: formula.Type
      direction: ASC
    order:
      - file.name
      - description
      - status
    sort:
      - property: file.name
        direction: ASC
  - type: table
    name: By Parent
    filters:
      and:
        - note.parent
        - "!list(note.parent).isEmpty()"
    groupBy:
      property: parent
      direction: ASC
    order:
      - file.name
      - formula.Type
      - description
    sort:
      - property: file.name
        direction: ASC
  - type: table
    name: Needs Attention
    filters:
      and:
        - formula.Review != ""
    groupBy:
      property: formula.Type
      direction: ASC
    order:
      - file.name
      - formula.Review
      - parent
      - status
      - categories
      - description
    sort:
      - property: file.name
        direction: ASC
    columnSize:
      formula.Review: 271
  - type: table
    name: Recently Modified
    order:
      - file.name
      - formula.Type
      - modified
    sort:
      - property: modified
        direction: DESC
    limit: 20

```
