<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Mautic\EmailBundle\Model\EmailStatModel;
use Mautic\EmailBundle\MonitoredEmail\Processor\Reply as MauticReply;
use Mautic\LeadBundle\Entity\DoNotContact;
use Mautic\LeadBundle\Model\DoNotContact as DoNotContactModel;
use Mautic\LeadBundle\Model\LeadModel;
use MauticPlugin\ArinoxOutreachBundle\Reply\Classifier;
use MauticPlugin\ArinoxOutreachBundle\Reply\Message;

/**
 * Turns one incoming message into "stop emailing these people".
 */
final class ReplyProcessor
{
    public function __construct(
        private Contacts $contacts,
        private State $state,
        private LeadModel $leads,
        private DoNotContactModel $doNotContact,
        private EmailStatModel $stats,
        private MauticReply $mauticReply,
    ) {
    }

    /**
     * @param string[] $ownDomains our own company domains, whose mail is never a prospect's reply
     *
     * @return string what happened: seen, ignored, unmatched, reply, opt_out or auto
     */
    public function process(Message $message, array $ownDomains): string
    {
        if ($this->state->seen($message->id)) {
            return 'seen';
        }
        $outcome = $this->act($message, $ownDomains);
        // Only marked once it has been acted on, so a failure is retried next time.
        $this->state->markSeen($message->id);

        return $outcome;
    }

    /**
     * @param string[] $ownDomains
     */
    private function act(Message $message, array $ownDomains): string
    {
        $kind   = Classifier::classify($message);
        $domain = Classifier::companyDomain($message->from);
        if (Classifier::IGNORE === $kind || (null !== $domain && in_array($domain, $ownDomains, true))) {
            return 'ignored';
        }

        $sender = $this->contacts->withEmail($message->from);
        // An out of office says nothing about colleagues; a real answer from a company stops them all.
        $others = Classifier::AUTO !== $kind && null !== $domain ? array_diff($this->contacts->atDomain($domain), $sender) : [];
        if (!$sender && !$others) {
            return 'unmatched';
        }

        foreach ($sender as $id) {
            match ($kind) {
                Classifier::OPT_OUT => $this->stop($id, DoNotContact::UNSUBSCRIBED, 'Outreach: asked to stop', 'opted-out'),
                Classifier::AUTO    => $this->stop($id, DoNotContact::MANUAL, 'Outreach: automatic reply, check before resuming', 'auto-reply'),
                default             => $this->stop($id, DoNotContact::MANUAL, 'Outreach: replied', 'replied'),
            };
            if (Classifier::REPLY === $kind) {
                $this->recordReply($id, $message->id);
            }
        }
        foreach ($others as $id) {
            $this->stop($id, DoNotContact::MANUAL, 'Outreach: a colleague replied', 'colleague-replied');
        }

        return $kind;
    }

    private function stop(int $id, int $reason, string $comment, string $tag): void
    {
        $lead = $this->leads->getEntity($id);
        if (null === $lead) {
            return;
        }
        $this->doNotContact->addDncForContact($lead, 'email', $reason, $comment);
        $this->leads->modifyTags($lead, [$tag]);
    }

    /**
     * Lets Mautic's own reply reports and campaign decisions see the answer.
     */
    private function recordReply(int $id, string $messageId): void
    {
        $stat = $this->stats->getRepository()->findOneBy(['lead' => $id], ['dateSent' => 'DESC']);
        if (null !== $stat && $stat->getTrackingHash()) {
            $this->mauticReply->createReplyByHash($stat->getTrackingHash(), substr($messageId, 0, 190));
        }
    }
}
