<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Command;

use Mautic\CoreBundle\Helper\CoreParametersHelper;
use MauticPlugin\ArinoxOutreachBundle\Reply\Classifier;
use MauticPlugin\ArinoxOutreachBundle\Service\ImapMailbox;
use MauticPlugin\ArinoxOutreachBundle\Service\ReplyProcessor;
use MauticPlugin\ArinoxOutreachBundle\Service\Settings;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Exits with an error when the mailbox cannot be read, so the schedule can refuse to send.
 */
#[AsCommand(name: 'arinox:replies:check', description: 'Stop emailing people who have replied.')]
final class CheckRepliesCommand extends Command
{
    public function __construct(
        private Settings $settings,
        private ImapMailbox $mailbox,
        private ReplyProcessor $processor,
        private CoreParametersHelper $parameters,
    ) {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $keys = $this->settings->keys();
            if (empty($keys['imap_host']) || empty($keys['imap_user']) || empty($keys['imap_password'])) {
                throw new \RuntimeException('The reply mailbox is not filled in under Settings, Plugins, Arinox Outreach.');
            }

            $own = array_values(array_filter(array_map(
                static fn (mixed $address): ?string => Classifier::companyDomain((string) $address),
                [$keys['imap_user'], $this->parameters->get('mailer_from_email'), $this->parameters->get('mailer_reply_to_email')],
            )));
            $since  = new \DateTimeImmutable('-14 days');
            $counts = [];
            foreach (explode(',', (string) ($keys['imap_folders'] ?? '') ?: 'INBOX') as $folder) {
                foreach ($this->mailbox->since($keys, trim($folder), $since) as $message) {
                    $outcome          = $this->processor->process($message, $own);
                    $counts[$outcome] = ($counts[$outcome] ?? 0) + 1;
                }
            }
        } catch (\Throwable $e) {
            $output->writeln('<error>Reply check failed: '.$e->getMessage().'</error>');

            return Command::FAILURE;
        }

        ksort($counts);
        $output->writeln('Reply check done. '.($counts ? json_encode($counts) : 'No messages.'));

        return Command::SUCCESS;
    }
}
