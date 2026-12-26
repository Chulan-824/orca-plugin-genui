# live-publication Specification

## Purpose

Keep invalid drafts out of Live history while allowing users to correct and publish their work.

## Requirements

### Requirement: Validated Live publication
Playground and the worker SHALL reject a spec with compilation or evaluation errors before modifying Live history.

#### Scenario: Invalid input
- **WHEN** a draft has syntax or evaluation errors
- **THEN** the user sees diagnostics, retains the editable draft and cannot publish it

#### Scenario: Direct invalid publication
- **WHEN** the worker receives an invalid spec directly
- **THEN** it reports an error and neither saves nor announces an entry

#### Scenario: Corrected input
- **WHEN** a valid corrected draft is published
- **THEN** Live displays one new card while retaining prior history within the existing limit
