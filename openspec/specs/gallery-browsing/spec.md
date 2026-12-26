# gallery-browsing Specification

## Purpose

Let users browse the complete catalog and choose between primary examples and all available variants.

## Requirements

### Requirement: Complete gallery
All SHALL expose the entire catalog in group order without duplicates or an implicit cutoff.

#### Scenario: Browse everything
- **WHEN** the query is empty and All is selected
- **THEN** every component is listed once, including the last group

#### Scenario: Switch to a group
- **WHEN** a group replaces All
- **THEN** only its components appear even after previous requests finish

### Requirement: Primary selection
Primary SHALL prefer the unqualified file for a component regardless of filename order.

#### Scenario: Variant precedes primary
- **WHEN** Chart-area.ui precedes Chart.ui in the returned list
- **THEN** Primary shows Chart.ui and All variants includes both

#### Scenario: No primary
- **WHEN** only variants are available
- **THEN** Primary shows the first available example
