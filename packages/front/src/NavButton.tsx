import React from 'react'
import { NavLink, type NavLinkProps } from 'react-router-dom'

export default (props: NavLinkProps) => (
  <NavLink
    className="no-style-link button button-push_button-small button-push_button-primary button button-push_button-small"
    {...props}
  ></NavLink>
)
