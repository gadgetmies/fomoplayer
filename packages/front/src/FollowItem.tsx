import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import React, { Component } from 'react'
import ExternalLink from './ExternalLink'
import SpinnerButton from './SpinnerButton'

interface FollowItemProps {
  onClick?: () => unknown
  loading?: boolean
  disabled?: boolean | string | null
  following?: boolean
  url?: string
  title?: React.ReactNode
  storeName: string
}

class FollowItem extends Component<FollowItemProps> {
  constructor(props: FollowItemProps) {
    super(props)
  }

  render() {
    return (
      <SpinnerButton
        size="large"
        onClick={this.props.onClick}
        loading={this.props.loading}
        disabled={this.props.disabled}
        icon={this.props.following ? 'heart-broken' : 'heart'}
      >
        {this.props.following ? 'Unfollow' : 'Follow'}{' '}
        <ExternalLink
          href={this.props.url}
          target="_blank"
          onClick={(e) => e.stopPropagation()}
          title={'Check details from store'}
        >
          {this.props.title}&nbsp;
        </ExternalLink>{' '}
        on {this.props.storeName}{' '}
        <span aria-hidden="true" className={`store-icon store-icon-${this.props.storeName.toLowerCase()}`} />{' '}
      </SpinnerButton>
    )
  }
}

export default FollowItem
