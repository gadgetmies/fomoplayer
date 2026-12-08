import React, { Component } from 'react'
import * as R from 'ramda'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

interface ExternalLinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  // Callers pass a possibly missing URL (null); React leaves the attribute out for both
  href?: string | null
  showIcon?: boolean
}

class ExternalLink extends Component<ExternalLinkProps> {
  constructor(props: ExternalLinkProps) {
    super(props)
  }

  static defaultProps = { showIcon: true }

  render() {
    return (
      <a
        onClick={(e) => e.stopPropagation()}
        className={`${this.props.className || ''} external-link link`}
        style={{ display: 'inline-flex' }}
        {...(R.omit(['children', 'showIcon'], this.props) as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>{this.props.children}</span>
        <span>{this.props.showIcon ? <FontAwesomeIcon icon="square-arrow-up-right" /> : null}</span>
      </a>
    )
  }
}

export default ExternalLink
