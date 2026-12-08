import { ACTIONS, Joyride, type Controls, type EventData, type Step } from 'react-joyride'
import React, { Component } from 'react'

interface OnboardingProps {
  active: boolean
  newUser?: boolean
  onOnboardingEnd: () => void
}

interface OnboardingState {
  onboardingIndex: number
  onboardingHelpers: Controls | null
  run?: boolean
}

class Onboarding extends Component<OnboardingProps, OnboardingState> {
  constructor(props: OnboardingProps) {
    super(props)
    this.state = {
      onboardingIndex: 0,
      onboardingHelpers: null,
    }
  }

  static steps = {
    Intro: {
      content: (
        <>
          <h2>Hi there! Welcome to the Fomo Player!</h2>
          <p>Follow this guide to go through the main features of the service to get going!</p>
        </>
      ),
      locale: {
        skip: <strong aria-label="skip">Thanks, but I'll find my own way around</strong>,
      },
      placement: 'center',
      target: 'body',
      dismissKeyAction: 'close',
      buttons: ['close', 'skip', 'primary'],
    },
    Settings: {
      target: '[data-onboarding-id=settings-button]',
      placement: 'right',
      content: (
        <p>Let's first click the Settings button to open the Settings and find an artist and label to follow.</p>
      ),
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    Search: {
      target: '[data-onboarding-id=follow-search]',
      placement: 'right',
      content: (
        <p>
          Input the name of an artist of a label you'd like to follow. All the new tracks that are released by the
          followed artists or labels will be automatically added to your collection and will be visible in the Tracks
          view.
        </p>
      ),
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    FollowItem: {
      target: '[data-onboarding-id=follow-item]',
      placement: 'top',
      content: (
        <>
          <p>Here are the artists and labels found from the supported stores for the term you entered.</p>
          <p>
            In case there are multiple results with the same name, you can click on the image to open the artist or
            label page on the services to confirm you are choosing the correct one.
          </p>
        </>
      ),
    },
    FollowButton: {
      target: '[data-onboarding-id=follow-button]:not([disabled])',
      placement: 'bottom',
      content: (
        <p>
          Click on the follow button to follow this artist. (Don't worry, you can remove the artist from the followed
          artists in later steps.)
        </p>
      ),
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    FollowedItem: {
      target: '[data-onboarding-id=followed-items]',
      placement: 'right-end',
      content: <p>The followed artists are shown here (and the labels below).</p>,
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    Star: {
      target: '[data-onboarding-id=star-button]',
      placement: 'right-end',
      content: (
        <p>
          To raise the new releases from the artist to the top of the list, you can add them as favorites by pressing
          the star button.
        </p>
      ),
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    Unfollow: {
      target: '[data-onboarding-id=unfollow-button]',
      placement: 'right-end',
      content: <p>To remove a follow, click the X.</p>,
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    Support: {
      target: '[data-onboarding-id=support-button]',
      placement: 'top',
      content: <p>Let's head to the Support popup to look at a few more things.</p>,
      data: { disableNext: true },
      locale: { next: 'Step' },
    },
    Instructions: {
      target: '[data-onboarding-id=instructions-button]',
      placement: 'bottom',
      content: (
        <p>
          There's a more detailed instructions page on Github that lists many more features, how they work (and in some
          cases also why they work the way they do).
        </p>
      ),
    },
    Issues: {
      target: '[data-onboarding-id=issues-button]',
      placement: 'bottom',
      content: (
        <p>
          The site is very much a work in progress, so it is probably not unusual to bump into issue. You can help make
          the site better by reporting an issue using the Report issue button in the menu (requires a GitHub account.).
        </p>
      ),
    },
    Improvements: {
      target: '[data-onboarding-id=improvements-button]',
      placement: 'bottom',
      content: (
        <p>
          You can also share your ideas on how to improve the service by clicking the Share improvement ideas button
          (also requires a GitHub account.).
        </p>
      ),
      dismissKeyAction: 'close',
    },
    Help: {
      target: '[data-onboarding-id=help-button]',
      placement: 'top',
      content: (
        <>
          <p>
            In case you get stuck or baffled, there are help buttons in some views to assist you in using this site.
          </p>
          <p>Otherwise, that's all for now. Hope you enjoy using the service and find interesting releases!</p>
        </>
      ),
      locale: {
        last: <strong aria-label="skip">Done</strong>,
      },
    },
  } satisfies Record<string, Step>

  static isCurrentStep(step: Step) {
    return Onboarding.state?.step.target === step.target
  }

  static moveToNextWhenItemVisible(itemSelector: string) {
    const item = document.querySelector(itemSelector)
    if (item) {
      Onboarding.helpers!.next()
    } else {
      setTimeout(() => Onboarding.moveToNextWhenItemVisible(itemSelector), 100)
    }
  }

  static helpers: Controls | null = null
  static state: EventData | null = null
  static onboarding = false
  // Set by the Joyride `onEvent` handler below; read by Menu and others.
  static active?: boolean

  render() {
    return (
      <Joyride
        steps={Object.values(Onboarding.steps)}
        run={this.props.active}
        continuous
        scrollToFirstStep
        options={{
          zIndex: 10000,
          // react-joyride 2's default accent; v3 defaults to black.
          primaryColor: '#f04',
          blockTargetInteraction: false,
          overlayClickAction: false,
          dismissKeyAction: false,
          showProgress: true,
          buttons: ['close', 'primary'],
        }}
        locale={{ nextWithProgress: 'Next (Step {current} of {total})' }}
        onEvent={(state: EventData, controls: Controls) => {
          // Other components advance the tour (e.g. when the highlighted button is clicked).
          Onboarding.helpers = controls
          Onboarding.state = state
          Onboarding.active = state.status === 'running'
          const nextButton = document.querySelector('.react-joyride__tooltip [data-action=primary]')
          if (state.step?.data?.disableNext === true) {
            nextButton?.setAttribute('disabled', '')
          } else {
            nextButton?.removeAttribute('disabled')
          }

          if (state.action === ACTIONS.CLOSE) {
            this.setState({ run: false })
            this.props.onOnboardingEnd()
          }
        }}
      />
    )
  }
}

export default Onboarding
