# cart-popup-search Specification

## Purpose
How the search in a cart popup filters the carts it lists by name, on track rows, in the player and on the notifications page.
## Requirements
### Requirement: The cart popup search filters carts by name
Every cart popup search box SHALL list only the carts whose name contains the typed text, ignoring letter case. This
covers the cart popup of a track row, of the player panel and of the notifications page, and the cart selector of the
top bar. An empty search SHALL list every cart. Typing in the search box SHALL NOT raise an error.

#### Scenario: Searching from a track row
- **WHEN** the user opens the cart popup of a track row and types part of a cart's name
- **THEN** only the carts whose names contain that text are listed, and no error is shown

#### Scenario: Searching from the player panel
- **WHEN** the user opens the cart popup in the player panel and types part of a cart's name
- **THEN** only the carts whose names contain that text are listed

#### Scenario: Clearing the search
- **WHEN** the user clears the search box
- **THEN** every cart is listed again

