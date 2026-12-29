<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Mautic\LeadBundle\Model\LeadModel;

/**
 * Starts a few new people each weekday. Campaign segments require the outreach-live tag.
 */
final class LeadReleaser
{
    private const BOUNCE_LIMIT = 3;

    public function __construct(
        private Settings $settings,
        private State $state,
        private Contacts $contacts,
        private LeadModel $leads,
    ) {
    }

    public function release(\DateTimeImmutable $now): string
    {
        $today = $now->format('Y-m-d');

        if ($this->settings->paused()) {
            return 'Nothing released: starting new people is paused.';
        }
        if ((int) $now->format('N') > 5) {
            return 'Nothing released: it is the weekend.';
        }
        if ($this->state->releasedOn() === $today) {
            return 'Nothing released: today is already done.';
        }
        $bounces = $this->contacts->recentBounces(7);
        if ($bounces >= self::BOUNCE_LIMIT) {
            return "Nothing released: $bounces addresses bounced in the last 7 days. Check the list before going on.";
        }

        $ids = $this->contacts->waiting($this->settings->perDay());
        // Recorded first: after a crash it is better to start too few than too many.
        $this->state->setReleasedOn($today);
        foreach ($ids as $id) {
            $lead = $this->leads->getEntity($id);
            if (null !== $lead) {
                $this->leads->modifyTags($lead, [Contacts::LIVE], [Contacts::READY]);
            }
        }

        return 'Released '.count($ids).' people.';
    }
}
