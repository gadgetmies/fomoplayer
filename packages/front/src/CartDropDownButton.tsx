import DropDownButton from './DropDownButton'
import SearchBar from './SearchBar'
import * as R from 'ramda'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { NavLink } from 'react-router-dom'
import React, { useState } from 'react'
import { cartNameMatches } from './cartNameMatches'
import type { Cart } from 'fomoplayer_shared/types'

type CartListEntry = Pick<Cart, 'id' | 'name'>

export interface CartDropDownButtonProps {
  processingTrack?: boolean
  processingCart?: boolean
  inCart?: unknown
  removeLabel?: string
  addLabel?: string
  trackId: number | string | undefined
  carts: CartListEntry[]
  currentCartId?: number | string
  cartFilter: string
  inCarts: { id: number }[]
  buttonClassName?: string
  popupAbove?: boolean
  popupClassName?: string
  onCartFilterChange: (value: string) => void
  onClearCartFilter?: () => void
  // Method signatures, so callers whose handler takes narrower arguments (a numeric cart id, a boolean) still fit.
  onCartButtonClick?(
    trackId: number | string | undefined,
    cartId: number | string | undefined,
    inCart: unknown,
  ): unknown
  onCreateCartClick?(name: string): Promise<{ id: number } | undefined>
  selectedCartIsPurchased?: boolean
  onMarkPurchasedButtonClick?(trackId: number | string | undefined): unknown
  disabled?: boolean
}

export const CartDropDownButton = ({
  processingTrack,
  processingCart,
  inCart,
  removeLabel,
  addLabel = 'Add to default cart',
  trackId,
  carts,
  currentCartId,
  cartFilter,
  inCarts,
  buttonClassName,
  popupClassName,
  onCartFilterChange,
  onClearCartFilter,
  onCartButtonClick,
  onCreateCartClick,
  selectedCartIsPurchased,
  onMarkPurchasedButtonClick,
  disabled,
}: CartDropDownButtonProps) => {
  const [newCartName, setNewCartName] = useState('')
  return (
    <DropDownButton
      icon={inCart ? 'minus' : 'cart-plus'}
      title={inCart ? removeLabel : addLabel}
      buttonClassName={buttonClassName || ''}
      popupClassName={`cart-popup popup_content-small ${popupClassName || ''}`}
      buttonStyle={{ opacity: 1 }}
      popupStyle={{ overflow: 'hidden' }}
      loading={processingTrack}
      disabled={processingCart || disabled}
      // Keep the popup open while a cart request runs, so a track can be put in several carts in a row; the buttons
      // inside it disable themselves meanwhile.
      popupDisabled={Boolean(disabled)}
      onClick={(e) => {
        e.stopPropagation()
        return onCartButtonClick!(trackId, currentCartId, inCart)
      }}
    >
      {/* Clicks in the popup stay in it: on a track row they would otherwise play the track. */}
      <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <SearchBar
          placeholder={'Search'}
          styles={'large dark'}
          value={cartFilter}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => onCartFilterChange(e.target.value)}
          onClearSearch={onClearCartFilter}
        />
      </div>
      <div
        className={'carts-list'}
        style={{ flex: 1 }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {carts.length === 0
          ? 'Loading carts...'
          : carts
              .filter(({ name }) => cartNameMatches(name, cartFilter))
              .map(({ id: cartId, name }) => {
                const isInCart = inCarts.find(R.propEq(cartId, 'id'))
                return (
                  <button
                    disabled={processingCart}
                    className="button button-push_button button-push_button-small button-push_button-primary cart-button"
                    onClick={(e) => {
                      e.stopPropagation()
                      return onCartButtonClick!(trackId, cartId, isInCart)
                    }}
                    key={`cart-${cartId}`}
                  >
                    <FontAwesomeIcon icon={isInCart ? 'minus' : 'plus'} style={{ marginRight: 6 }} /> {name}
                  </button>
                )
              })}
      </div>
      <div style={{ paddingBottom: 24 }}>
        <hr className={'popup-divider'} />
        <div className={'input-layout'}>
          <input
            placeholder={'New cart'}
            style={{ flex: 1 }}
            className={'cart-popup-input text-input text-input-large text-input-dark'}
            value={newCartName}
            onChange={(e) => setNewCartName(e.target.value)}
            onClick={(e) => e.stopPropagation()}
          />
          <button
            className="button button-push_button button-push_button-small button-push_button-primary"
            onClick={async (e) => {
              e.stopPropagation()
              setNewCartName('')
              // TODO(types): onCreateCartClick may resolve to undefined (Track/Preview type it as Cart | undefined), which this destructuring would throw on
              const { id: cartId } = (await onCreateCartClick!(newCartName)) as { id: number }
              await onCartButtonClick!(trackId, cartId, false)
            }}
            disabled={processingCart || newCartName === ''}
          >
            <FontAwesomeIcon icon="plus" />
          </button>
        </div>
        <hr className={'popup-divider'} />
        {!selectedCartIsPurchased && (
          <button
            disabled={processingCart}
            style={{ display: 'block', width: '100%', marginBottom: 4, whiteSpace: 'normal' }}
            className="button button-push_button button-push_button-small button-push_button-primary"
            onClick={(e) => {
              e.stopPropagation()
              return onMarkPurchasedButtonClick!(trackId)
            }}
          >
            Mark purchased and remove from carts
          </button>
        )}
        <div style={{ textAlign: 'center', width: '100%' }}>
          <NavLink to={'/settings/carts'} style={{ textAlign: 'center' }}>
            Manage carts in settings
          </NavLink>
        </div>
      </div>
    </DropDownButton>
  )
}
